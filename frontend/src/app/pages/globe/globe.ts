import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, ElementRef, afterNextRender, computed, effect, inject, signal, viewChild } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import {
  Cartesian3,
  CesiumWidget,
  Color,
  EasingFunction,
  GridImageryProvider,
  Material,
  PointPrimitive,
  PointPrimitiveCollection,
  PolylineCollection,
  ScreenSpaceEventHandler,
  ScreenSpaceEventType,
} from 'cesium';
import { MatDialog } from '@angular/material/dialog';
import { OrbitGroup, OrbitObject } from '../../models/orbit.model';
import { CatalogService } from '../../services/catalog.service';
import { CategorizeData, CategorizeDialog, CategorizeResult } from './categorize-dialog';

/** Where an object's elements came from: CelesTrak's GP groups, shown on the selected object's card. */
const SOURCES: Record<OrbitGroup, string> = {
  active: 'Active satellites',
  'fengyun-1c': 'Fengyun-1C debris (2007 anti-satellite test)',
  'cosmos-2251': 'Cosmos 2251 debris (2009 collision)',
  'iridium-33': 'Iridium 33 debris (2009 collision)',
  approximate: 'Approximate position',
};

/** The layers: one per verdict, the same split as the point colors. */
type Verdict = 'trash' | 'not_trash' | 'unknown';
const LAYERS: { id: Verdict; name: string }[] = [
  { id: 'trash', name: 'Trash' },
  { id: 'not_trash', name: 'Not trash' },
  { id: 'unknown', name: 'Unknown' },
];
// The same colors as the --trash, --ok and --violet-light tokens; Cesium needs them as values.
const TRASH = Color.fromCssColorString('#ff4d6d');
const NOT_TRASH = Color.fromCssColorString('#34e0a1');
const UNKNOWN = Color.fromCssColorString('#c9b8ff');
// ~19k points, most of them in low orbit: small and see-through, so the globe and coastlines show through the swarm
const POINT_SIZE = 3;
/** The selected object stands out from the swarm. */
const SELECTED_SIZE = 10;
/** How far above a focused object the camera stops, in meters. */
const FOCUS_HEIGHT_M = 6_000_000;
const POINT_ALPHA = 0.55;
const GLOBE = Color.fromCssColorString('#060c1a');
const GRID = Color.fromCssColorString('#4cc9f0');
const REFRESH_MS = 5000;
/** Lifts coastlines slightly so straight segments between points don't dip under the globe's surface. */
const COASTLINE_HEIGHT_M = 2000;

/** One slow turn every two minutes, resuming after a few seconds without input. */
const SPIN_RAD_PER_MS = (2 * Math.PI) / 120_000;
const IDLE_MS = 4000;
const START_VIEW = Cartesian3.fromDegrees(-100, 20, 90_000_000);
const HOME_VIEW = Cartesian3.fromDegrees(-40, 20, 25_000_000);

/** Natural Earth 1:110m coastlines (public domain), shipped in public/data. */
interface Coastlines {
  features: { geometry: { coordinates: [number, number][] } }[];
}

/** The model's verdict when there is one, otherwise the catalog's label. null means unknown. */
const isTrash = (o: OrbitObject) => o.prediction?.isTrash ?? (o.label === null ? null : o.label === 'trash');

const verdictOf = (o: OrbitObject): Verdict => {
  const trash = isTrash(o);
  return trash === null ? 'unknown' : trash ? 'trash' : 'not_trash';
};

/** Starlink is over half the points and hides everything under it, so it gets its own toggle. */
const isStarlink = (o: OrbitObject) => o.name.startsWith('STARLINK');

/** The 3D globe (or the altitude × inclination chart), with layer controls and the selected object. */
@Component({
  selector: 'app-globe',
  template: `
    <div class="viewport" #viewport>
      @if (status() !== 'ready') {
        <p class="status" [class.error]="status() === 'error'">{{ statusText() }}</p>
      }
    </div>

    <section class="panel controls">
      <span class="dim">Layers</span>
      @for (layer of layers(); track layer.id) {
        <label class="layer">
          <input type="checkbox" [checked]="shown().has(layer.id)" (change)="toggle(layer.id)" />
          <i class="swatch" [class]="layer.id"></i>{{ layer.name }}
          <span class="dim count">{{ layer.count.toLocaleString() }}</span>
        </label>
      }
      <label class="layer">
        <input type="checkbox" [checked]="starlink()" (change)="starlink.set(!starlink())" />
        Starlink <span class="dim count">{{ starlinkCount().toLocaleString() }}</span>
      </label>
      <label class="layer">
        <input type="checkbox" [checked]="kessler()" (change)="kessler.set(!kessler())" />
        <span class="tip" tabindex="0" [attr.data-tip]="kesslerTip">Kessler mode</span>
        <span class="dim">(fade all but trash)</span>
      </label>
      <p class="dim note">
        The red clusters are debris from China's 2007 Fengyun-1C anti-satellite test and the 2009 collision between
        Iridium 33 and Cosmos 2251.
      </p>
    </section>

    <section class="panel selected">
      @if (selected(); as object) {
        <h2>{{ object.name }}</h2>
        <dl>
          <dt>NORAD ID</dt><dd>{{ object.noradId }}</dd>
          <dt>Position from</dt><dd>{{ source(object.group) }}</dd>
          <dt>Catalog says</dt><dd>{{ object.label === null ? 'Unknown' : object.label === 'trash' ? 'Trash' : 'Not trash' }}</dd>
          <dt>Model says</dt>
          <dd>{{ object.prediction ? (object.prediction.isTrash ? 'Trash' : 'Not trash') : 'No model yet' }}</dd>
          @if (object.group !== 'approximate') {
            <dt>Orbit data as of</dt><dd>{{ object.elements.EPOCH.slice(0, 16).replace('T', ' ') }} UTC</dd>
          }
        </dl>
        <button type="button" class="btn ghost" (click)="categorize(object.noradId)">Categorize this object</button>
      } @else {
        <h2>Selected object</h2>
        @if (focusNote()) {
          <p class="dim">{{ focusNote() }}</p>
        }
        <p class="dim">Click an object on the globe to see its details, or pick one from the catalog or enter an orbit.</p>
        <button type="button" class="btn ghost" (click)="categorize()">Categorize an object</button>
      }
    </section>

    @if (status() === 'ready') {
      <p class="dim footer">
        Showing {{ objects().length.toLocaleString() }} objects. Positions come from CelesTrak, except for unknown
        objects: their positions aren't published either, so they're approximated from their orbit's height, shape and
        tilt in the catalog.
      </p>
    }
  `,
  styles: `
    :host {
      position: relative;
      flex: 1;
      display: flex;
      flex-direction: column;
      gap: 16px;
      min-height: 560px;
    }
    .viewport {
      position: relative;
      flex: 1;
      overflow: hidden;
      border-radius: var(--radius);
    }
    .viewport ::ng-deep .cesium-widget,
    .viewport ::ng-deep .cesium-widget canvas {
      display: block;
      width: 100%;
      height: 100%;
    }
    /* Hidden while the globe uses no third-party map data. Show it again if any imagery needs attribution. */
    .viewport ::ng-deep .cesium-widget-credits {
      display: none;
    }
    .status {
      position: absolute;
      left: 50%;
      bottom: 24px;
      z-index: 1;
      transform: translateX(-50%);
      margin: 0;
      color: var(--text-muted);
    }
    .status.error {
      color: var(--trash-text);
    }
    .controls,
    .selected {
      position: absolute;
      top: 20px;
      width: 260px;
    }
    .controls {
      left: 20px;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .selected {
      right: 20px;
      display: flex;
      flex-direction: column;
      gap: 14px;
    }
    .selected h2,
    .selected p {
      margin: 0;
    }
    .layer {
      display: flex;
      align-items: center;
      gap: 8px;
      font-size: 13px;
      color: var(--text-muted);
    }
    .count {
      margin-left: auto;
    }
    input {
      accent-color: var(--cyan);
    }
    .swatch {
      width: 8px;
      height: 8px;
      border-radius: 50%;
    }
    .swatch.trash {
      background: var(--trash);
    }
    .swatch.not_trash {
      background: var(--ok);
    }
    .swatch.unknown {
      background: var(--violet-light);
    }
    .note {
      margin: 0;
      font-size: 12px;
      line-height: 1.5;
    }
    dl {
      display: grid;
      grid-template-columns: auto 1fr;
      gap: 6px 12px;
      margin: 0;
      font-size: 13px;
    }
    dt {
      color: var(--text-dim);
    }
    dd {
      margin: 0;
    }
    .footer {
      position: absolute;
      left: 20px;
      bottom: 12px;
      max-width: 720px;
      margin: 0;
      line-height: 1.5;
    }
    @media (max-width: 800px) {
      .controls,
      .selected,
      .footer {
        position: static;
        width: auto;
      }
      .viewport {
        min-height: 320px;
      }
    }
  `,
})
export class Globe {
  private readonly catalog = inject(CatalogService);
  private readonly http = inject(HttpClient);
  private readonly dialog = inject(MatDialog);
  /** ?norad= from the Data page's Globe button: select that object and fly to it once positions arrive. */
  private focusId = Number(inject(ActivatedRoute).snapshot.queryParamMap.get('norad')) || null;
  protected readonly focusNote = signal('');
  private flyTo?: (position: Cartesian3) => void;
  private readonly viewport = viewChild.required<ElementRef<HTMLElement>>('viewport');

  protected readonly kesslerTip =
    'Kessler syndrome: once enough debris is up there, collisions make more debris, which causes more collisions. This mode shows only the trash.';
  protected readonly kessler = signal(false);
  protected readonly shown = signal(new Set(LAYERS.map((l) => l.id)));
  protected readonly starlink = signal(true);
  protected readonly selected = signal<OrbitObject | null>(null);
  protected readonly objects = signal<OrbitObject[]>([]);
  protected readonly status = signal<'loading' | 'ready' | 'empty' | 'error'>('loading');
  protected readonly error = signal('');

  protected readonly layers = computed(() =>
    LAYERS.map((l) => ({ ...l, count: this.objects().filter((o) => verdictOf(o) === l.id).length })),
  );
  protected readonly starlinkCount = computed(() => this.objects().filter(isStarlink).length);
  protected readonly statusText = computed(
    () =>
      ({
        loading: 'Loading positions…',
        empty: 'No positions yet. Objects appear here after the first catalog pull.',
        error: `Couldn't load positions: ${this.error()}`,
        ready: '',
      })[this.status()],
  );

  private points: PointPrimitive[] = [];
  /** 1 where the latest positions placed the point, 0 where SGP4 failed. */
  private placed = new Uint8Array();

  constructor() {
    const destroyRef = inject(DestroyRef);

    afterNextRender(() => {
      // Stylized Earth: a dark sphere with coastline outlines. No map service, so no account or token.
      const widget = new CesiumWidget(this.viewport().nativeElement, {
        baseLayer: false,
        skyBox: false,
        contextOptions: { webgl: { alpha: true } },
      });
      widget.scene.globe.baseColor = GLOBE;
      // Ground atmosphere paints a bright haze over the whole globe; the thin glow at the edge stays.
      widget.scene.globe.showGroundAtmosphere = false;
      widget.imageryLayers.addImageryProvider(
        new GridImageryProvider({
          cells: 4,
          color: GRID.withAlpha(0.03),
          glowWidth: 0,
          backgroundColor: Color.TRANSPARENT,
        }),
      );
      // Transparent behind Earth, so the app's starfield shows through.
      widget.scene.backgroundColor = Color.TRANSPARENT;

      const coastlines = widget.scene.primitives.add(new PolylineCollection());
      const coastlineRequest = this.http.get<Coastlines>('data/coastlines.json').subscribe((data) => {
        for (const { geometry } of data.features) {
          coastlines.add({
            positions: Cartesian3.fromDegreesArrayHeights(
              geometry.coordinates.flatMap(([lon, lat]) => [lon, lat, COASTLINE_HEIGHT_M]),
            ),
            width: 1,
            material: Material.fromType('Color', { color: GRID.withAlpha(0.8) }),
          });
        }
      });

      const collection = widget.scene.primitives.add(new PointPrimitiveCollection());

      const input = new ScreenSpaceEventHandler(widget.scene.canvas);
      input.setInputAction(({ position }: ScreenSpaceEventHandler.PositionedEvent) => {
        this.selected.set(widget.scene.pick(position)?.id ?? null);
      }, ScreenSpaceEventType.LEFT_CLICK);

      // Fly in from far out, then spin slowly. Any drag, zoom or pinch pauses the spin until the user is idle again.
      const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
      let idleSince = Infinity;
      let interacting = false;
      // Holds the spin after flying to a focused object, until the user moves the camera themselves
      let held = this.focusId !== null;
      const pause = () => {
        idleSince = performance.now();
        held = false;
      };
      this.flyTo = (position) => {
        held = true;
        const destination = Cartesian3.multiplyByScalar(
          Cartesian3.normalize(position, new Cartesian3()),
          Cartesian3.magnitude(position) + FOCUS_HEIGHT_M,
          new Cartesian3(),
        );
        if (reduceMotion) {
          widget.camera.setView({ destination });
        } else {
          widget.camera.flyTo({ destination, duration: 2, easingFunction: EasingFunction.CUBIC_IN_OUT });
        }
      };
      const { LEFT_DOWN, RIGHT_DOWN, MIDDLE_DOWN, PINCH_START, LEFT_UP, RIGHT_UP, MIDDLE_UP, PINCH_END, WHEEL } =
        ScreenSpaceEventType;
      for (const type of [LEFT_DOWN, RIGHT_DOWN, MIDDLE_DOWN, PINCH_START]) {
        input.setInputAction(() => {
          interacting = true;
          pause();
        }, type);
      }
      for (const type of [LEFT_UP, RIGHT_UP, MIDDLE_UP, PINCH_END]) {
        input.setInputAction(() => {
          interacting = false;
          pause();
        }, type);
      }
      input.setInputAction(pause, WHEEL);

      if (reduceMotion) {
        widget.camera.setView({ destination: HOME_VIEW });
      } else if (this.focusId !== null) {
        // Skip the usual fly-in: the camera flies to the focused object once it has a position
        widget.camera.setView({ destination: HOME_VIEW });
        let last = performance.now();
        widget.scene.preRender.addEventListener(() => {
          const now = performance.now();
          if (!held && !interacting && now - idleSince > IDLE_MS) {
            widget.camera.rotate(Cartesian3.UNIT_Z, -SPIN_RAD_PER_MS * (now - last));
          }
          last = now;
        });
      } else {
        widget.camera.setView({ destination: START_VIEW });
        widget.camera.flyTo({
          destination: HOME_VIEW,
          duration: 2.5,
          easingFunction: EasingFunction.CUBIC_OUT,
          complete: () => (idleSince = performance.now() - IDLE_MS),
          cancel: pause,
        });
        let last = performance.now();
        widget.scene.preRender.addEventListener(() => {
          const now = performance.now();
          if (!held && !interacting && now - idleSince > IDLE_MS) {
            widget.camera.rotate(Cartesian3.UNIT_Z, -SPIN_RAD_PER_MS * (now - last));
          }
          last = now;
        });
      }

      const worker = new Worker(new URL('./orbit.worker', import.meta.url), { type: 'module' });
      worker.onmessage = ({ data }: MessageEvent<Float64Array>) => this.place(data);
      let timer: ReturnType<typeof setInterval> | undefined;

      const subscription = this.catalog.orbits().subscribe({
        next: (objects) => {
          this.objects.set(objects);
          this.status.set(objects.length ? 'ready' : 'empty');
          this.points = objects.map((object) => collection.add({ id: object, pixelSize: POINT_SIZE, show: false }));
          this.restyle();
          if (this.focusId !== null && !objects.some((o) => o.noradId === this.focusId)) {
            this.focusNote.set(`Object ${this.focusId} has no position on the globe.`);
            this.focusId = null;
          }
          worker.postMessage({ elements: objects.map((o) => o.elements), time: Date.now() });
          timer = setInterval(() => worker.postMessage({ time: Date.now() }), REFRESH_MS);
        },
        error: (error: HttpErrorResponse) => {
          // Until the backend route exists, a 404 just means there's nothing to show yet.
          this.status.set(error.status === 404 ? 'empty' : 'error');
          this.error.set(error.error?.message ?? error.message);
        },
      });

      destroyRef.onDestroy(() => {
        coastlineRequest.unsubscribe();
        subscription.unsubscribe();
        clearInterval(timer);
        worker.terminate();
        input.destroy();
        widget.destroy();
      });
    });

    // Layers, Kessler mode and the selection only change colors, sizes and visibility; positions stay put.
    effect(() => {
      this.selected();
      this.shown();
      this.starlink();
      this.kessler();
      this.restyle();
    });
  }

  protected toggle(layer: Verdict) {
    this.shown.update((shown) => {
      const next = new Set(shown);
      if (!next.delete(layer)) {
        next.add(layer);
      }
      return next;
    });
  }

  protected categorize(noradId?: number) {
    this.dialog
      .open<CategorizeDialog, CategorizeData, CategorizeResult>(CategorizeDialog, {
        data: { noradId },
        width: '880px',
        maxWidth: 'calc(100vw - 32px)',
      })
      .afterClosed()
      .subscribe((result) => {
        if (result) {
          this.focusId = result.showOnGlobe;
          this.focusNote.set('');
          this.focus();
        }
      });
  }

  protected source(group: OrbitGroup) {
    return SOURCES[group] ?? group;
  }

  /** Moves each point to its new position. NaN means SGP4 couldn't place it, so it stays hidden. */
  private place(positions: Float64Array) {
    this.points.forEach((point, i) => {
      const x = positions[i * 3];
      if (!Number.isNaN(x)) {
        point.position = new Cartesian3(x, positions[i * 3 + 1], positions[i * 3 + 2]);
      }
    });
    this.restyle(positions);
    this.focus();
  }

  /** On the first positions after opening with ?norad=, selects that object and flies the camera to it. */
  private focus() {
    // No positions yet: the first place() call will run this again
    if (this.focusId === null || this.placed.length === 0) {
      return;
    }
    const index = this.points.findIndex((point) => (point.id as OrbitObject).noradId === this.focusId);
    this.focusId = null;
    if (index === -1 || this.placed[index] !== 1) {
      this.focusNote.set("That object couldn't be placed on the globe right now.");
      return;
    }
    this.selected.set(this.points[index].id);
    this.flyTo?.(this.points[index].position);
  }

  private restyle(positions?: Float64Array) {
    if (positions) {
      this.placed = Uint8Array.from(this.points, (_, i) => (Number.isNaN(positions[i * 3]) ? 0 : 1));
    }
    const shown = this.shown();
    const starlink = this.starlink();
    const kessler = this.kessler();
    const selected = this.selected();
    this.points.forEach((point, i) => {
      const object: OrbitObject = point.id;
      const verdict = verdictOf(object);
      const color = verdict === 'unknown' ? UNKNOWN : verdict === 'trash' ? TRASH : NOT_TRASH;
      const isSelected = object === selected;
      point.color = isSelected ? color : color.withAlpha(kessler && verdict !== 'trash' ? 0.08 : POINT_ALPHA);
      point.pixelSize = isSelected ? SELECTED_SIZE : POINT_SIZE;
      point.outlineColor = Color.WHITE;
      point.outlineWidth = isSelected ? 2 : 0;
      // The selected object stays visible even if its layer is switched off
      point.show = this.placed[i] === 1 && (isSelected || (shown.has(verdict) && (starlink || !isStarlink(object))));
    });
  }
}
