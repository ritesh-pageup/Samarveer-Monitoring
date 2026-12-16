/**
 * onClick for <input type="date">: open the browser's calendar wherever the field is clicked. Needed when the input
 * is invisible under a styled label (a click there only focuses the hidden text), and nicer on visible fields too.
 */
export function openPicker(e) {
  try { e.currentTarget.showPicker?.(); } catch { /* not allowed here (e.g. no user gesture): the field still works */ }
}
