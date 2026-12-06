// The loading screen is only replaced once a main window attaches to it, so a cold start has to ask for one.
// A start asked to stay hidden leaves that to the tray or activate; one that already has a workspace window (a
// deep link opened it, say) is left as it is. The loading screen itself is not a workspace window.
export function openStartupWindow({ hiddenStart, windows, loadingWindow, open }) {
  if (hiddenStart || windows.some((win) => win !== loadingWindow)) return false;
  open();
  return true;
}
