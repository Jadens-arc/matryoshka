// SPDX-License-Identifier: GPL-3.0-only
// The samples that come with the editor (docs/ledger/samples.md D-1608): offered by Library > Samples' "Bundled sample".
// Each is the project's own or carries a CC0 license, and says where it comes from.
import type { SampleEdit } from './sample-edit';

export interface BundledSample {
  label: string;
  /** where it comes from and its license, shown when it is opened */
  source: string;
  /** it as an edit under sample number `num`: its audio at SAMPLE_RATE and its points */
  edit(num: number): SampleEdit;
}

export const BUNDLED_SAMPLES: BundledSample[] = [];

export const bundledEdit = (b: BundledSample, num: number): SampleEdit => b.edit(num);
