/* ============================================
   Sacra ITech — Recycle Bin
   Everything staff deleted in the last 30 days: restore it,
   or delete it permanently right now.
   The list and its rules are in ../../shared/js/recycle-bin-view.js.
   ============================================ */

import { mountRecycleBin } from '../../shared/js/recycle-bin-view.js';
import { openDialog } from '../../Sacradigit/js/admin-ui.js';
import { showToast } from './itech-shell.js';

mountRecycleBin({ dialog: openDialog, toast: showToast });
