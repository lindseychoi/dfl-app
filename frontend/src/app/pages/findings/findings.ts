import { Component } from '@angular/core';

/** The report on how well the model works. Every number comes from the training script's report.json in a later phase. */
@Component({
  selector: 'app-findings',
  template: `
    <span class="eyebrow">Findings</span>
    <h1>How well can orbit alone spot trash?</h1>
    <p class="muted">
      A random forest using perigee, apogee, inclination and period, tested on launches it never saw
      in training. "Trash" means debris, spent rocket bodies and payloads marked nonoperational.
    </p>

    <div class="tiles">
      @for (metric of metrics; track metric.label) {
        <div class="panel tile">
          <span class="muted"><span class="tip" tabindex="0" [attr.data-tip]="metric.tip">{{ metric.label }}</span></span>
          <span class="value">—</span>
        </div>
      }
    </div>

    <div class="sections">
      @for (section of sections; track section) {
        <section class="panel">
          <h2>{{ section }}</h2>
          <div class="placeholder">Arrives with report.json</div>
        </section>
      }
      <section class="panel">
        <h2>Limitations</h2>
        <ul class="muted">
          <li>A categorizer, not a detection system: it estimates a catalog label and doesn't find new debris.</li>
          <li>Operational status in the catalog can lag reality.</li>
          <li>Unknown-type objects are left out of training, so their predictions can't be scored.</li>
          <li>Confidence scores are not calibrated probabilities.</li>
        </ul>
      </section>
    </div>
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 20px;
    }
    h1 {
      font-size: 40px;
    }
    p {
      margin: 0;
      max-width: 760px;
    }
    .sections {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(340px, 1fr));
      gap: 16px;
    }
    ul {
      margin: 0;
      padding-left: 18px;
      line-height: 1.7;
    }
  `,
})
export class Findings {
  protected readonly metrics = [
    { label: 'Balanced accuracy', tip: 'Average recall on both classes. Always answering TRASH scores 0.50.' },
    { label: 'Trash recall', tip: 'Of everything that really is trash, the share the model caught.' },
    { label: 'Not-trash recall', tip: 'Of every working satellite, the share the model got right.' },
    { label: 'Random-split score', tip: 'The same model scored on a random split. The gap shows how much leakage inflates it.' },
  ];
  protected readonly sections = [
    'Confusion matrix',
    'What the model leans on',
    'Recall by kind of trash',
    'Most confidently trash',
    'The unknowns',
  ];
}
