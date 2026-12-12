import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { CatalogRow } from '../../models/catalog.model';
import { AuthService } from '../../services/auth.service';
import { CatalogService } from '../../services/catalog.service';
import { CategorizeData, CategorizeDialog } from './categorize-dialog';

const orbit = { perigee: 553, apogee: 2893, inclination: 32.87, period: 120.94 };
const vanguard = {
  ...orbit,
  noradId: 11,
  name: 'VANGUARD 2',
  hasOrbitalValues: true,
  label: null,
  prediction: null,
  disagrees: false,
} as CatalogRow;
const prediction = { isTrash: true, confidence: 0.992 };

function setup(data: CategorizeData = { row: vanguard }) {
  const close = vi.fn();
  TestBed.configureTestingModule({
    imports: [CategorizeDialog],
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: AuthService, useValue: { isLoggedIn: () => true } },
      { provide: MAT_DIALOG_DATA, useValue: data },
      { provide: MatDialogRef, useValue: { close } },
    ],
  });
  const fixture = TestBed.createComponent(CategorizeDialog);
  fixture.detectChanges();
  const http = TestBed.inject(HttpTestingController);
  const catalog = TestBed.inject(CatalogService);
  const element: HTMLElement = fixture.nativeElement;
  const submit = () => {
    element.querySelector<HTMLButtonElement>('button[type=submit]')!.click();
    return http.expectOne('/api/v1/ml/predict');
  };
  return { fixture, element, catalog, http, close, submit };
}

describe('Catalog predictions', () => {
  it('updates the cached globe and grid when a picked object is categorized', () => {
    const { fixture, element, catalog, http, close, submit } = setup();
    const request = submit();
    expect(request.request.body).toEqual({ ...orbit, noradId: 11 });
    request.flush({ ...prediction, modelVersion: 'v1' });
    fixture.detectChanges();
    element.querySelector<HTMLButtonElement>('.object button')!.click();
    expect(close).toHaveBeenCalledWith({ showOnGlobe: 11 });
    expect(catalog.predictionFor(vanguard)).toEqual(prediction);
    expect(catalog.withPredictions([vanguard])[0]).toMatchObject({
      prediction,
      label: null,
      disagrees: false,
    });
    expect(catalog.predictionFor({ noradId: 5, prediction: null })).toBeNull();
    catalog.clear();
    expect(catalog.predictionFor(vanguard)).toBeNull();
    http.verify();
  });

  it('keeps edited measurements separate from the picked object', () => {
    const { element, catalog, submit } = setup();
    const input = element.querySelector<HTMLInputElement>('input[type=number]')!;
    input.value = '500';
    input.dispatchEvent(new Event('input'));
    const request = submit();
    expect(request.request.body.noradId).toBeUndefined();
    request.flush({ ...prediction, modelVersion: 'v1' });
    expect(catalog.predictionFor(vanguard)).toBeNull();
  });

  it('replaces an earlier verdict when categorizing from the globe by NORAD ID', () => {
    const { http, fixture, catalog, submit } = setup({ noradId: 11 });
    const row = { ...vanguard, label: 'trash' as const, prediction };
    http.expectOne('/api/v1/objects/11').flush(row);
    fixture.detectChanges();
    const updated = { isTrash: false, confidence: 0.84 };
    submit().flush({ ...updated, modelVersion: 'v2' });
    expect(catalog.predictionFor(row)).toEqual(updated);
    expect(catalog.withPredictions([row])[0].disagrees).toBe(true);
    http.verify();
  });

  it('applies a late prediction only to the submitted object', () => {
    const { fixture, element, catalog, submit } = setup();
    const request = submit();
    element.querySelectorAll<HTMLButtonElement>('.toggle button')[1].click();
    request.flush({ ...prediction, modelVersion: 'v1' });
    fixture.detectChanges();
    expect(element.querySelector('.result')).toBeNull();
    expect(catalog.predictionFor(vanguard)).toEqual(prediction);
  });
});
