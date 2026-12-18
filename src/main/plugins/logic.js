window.addEventListener('message', event => {
  if (event.source !== window || event.data !== 'bohu:port' || !event.ports.length) return
  const [port] = event.ports
  port.onmessage = async ({ data }) => {
    try {
      port.postMessage({ id: data.id, value: await window.run(data.input) })
    } catch (error) {
      port.postMessage({ id: data.id, error: String(error) })
    }
  }
}, { once: true })
