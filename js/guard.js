// WebView has no setting that stops WebRTC's UDP (Electron's setWebRTCIPHandlingPolicy): the page gets no WebRTC.
// Runs in every frame at document start; test/leaks proves it.
(() => {
  for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCDataChannel', 'RTCIceTransport', 'RTCDtlsTransport', 'RTCSctpTransport', 'WebTransport']) {
    try { Object.defineProperty(window, name, { value: undefined, writable: false, configurable: false }) } catch {}
  }
})()
