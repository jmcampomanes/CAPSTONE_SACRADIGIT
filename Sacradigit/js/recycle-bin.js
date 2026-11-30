/* ============================================
   SacraDigit Admin — Recycle Bin
   Runs after dashboard.js. Everything staff deleted in the last
   30 days: restore it, or delete it permanently right now.
   The list and its rules are in ../../shared/js/recycle-bin-view.js.
   ============================================ */

import { mountRecycleBin } from '../../shared/js/recycle-bin-view.js';
import { openDialog, showToast } from './admin-ui.js';

mountRecycleBin({ dialog: openDialog, toast: showToast });
