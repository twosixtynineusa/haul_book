import { ConversionError } from '../common';
import type { Importer } from './types';

/** Visible placeholder only: no file layout has been implemented yet. */
export const pcMilerImporter: Importer = {
  id: 'pc-miler',
  detect: () => false,
  read: () => {
    throw new ConversionError('PC Miler import is coming soon.');
  },
};
