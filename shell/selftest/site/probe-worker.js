// the threads check: a worker that writes to the memory it shares with the page
onmessage = (e) => {
  Atomics.store(e.data, 0, 7)
  postMessage(null)
}
