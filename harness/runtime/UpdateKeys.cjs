const { ipcRenderer } = require('electron')

// Playwright sends keyboard events via Chromium, bypassing native menu accelerators.
window.addEventListener(
  'keydown',
  (event) => {
    if (!event.altKey || !/^Digit[0-8]$/.test(event.code)) return
    event.preventDefault()
    ipcRenderer.send('fixture:update-key', Number(event.code.slice(-1)), event.shiftKey)
  },
  true,
)
