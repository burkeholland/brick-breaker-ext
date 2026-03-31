// Service worker: inject the game into the active tab on icon click
chrome.action.onClicked.addListener(async (tab) => {
  // Don't inject into chrome:// or extension pages
  if (tab.url && (tab.url.startsWith('chrome://') || tab.url.startsWith('chrome-extension://'))) {
    return;
  }

  try {
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['content.js']
    });
  } catch (err) {
    console.error('Brick Breaker: Failed to inject content script', err);
  }
});
