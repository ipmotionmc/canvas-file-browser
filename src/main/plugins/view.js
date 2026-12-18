(() => {
  const waiting = new Map()
  let serial = 0
  const ready = new Promise(resolve => {
    window.addEventListener('message', event => {
      if (event.source !== window || event.data !== 'bohu:port' || !event.ports.length) return
      const [port] = event.ports
      port.onmessage = ({ data }) => {
        const call = waiting.get(data?.id)
        if (call) call(data)
      }
      resolve(port)
    }, { once: true })
  })

  async function request(route, options) {
    const response = await fetch('/' + route, options)
    if (!response.ok) throw Error('Plugin request failed (' + response.status + ')')
    return response
  }

  window.bohu = Object.freeze({
    info: async () => (await request('info')).json(),
    marker: async () => (await request('marker')).json(),
    table: async () => (await request('table')).json(),
    text: async (path = '') => (await request('text?path=' + encodeURIComponent(path))).text(),
    list: async (path = '') => (await request('list?path=' + encodeURIComponent(path))).json(),
    asset: (path = '') => '/asset?path=' + encodeURIComponent(path),
    save: async marker => { await request('save', { method: 'POST', body: JSON.stringify(marker) }) },
    run: input => new Promise((resolve, reject) => {
      if (!window.bohuHasLogic) return reject(Error('No logic process declared'))
      const id = ++serial
      const timer = setTimeout(() => {
        finish({ error: 'Logic timed out' })
        void request('logic-timeout', { method: 'POST' }).catch(() => {})
      }, 15000)
      function finish({ error, value }) {
        waiting.delete(id)
        clearTimeout(timer)
        if (error) reject(Error(error))
        else resolve(value)
      }
      waiting.set(id, finish)
      ready.then(port => {
        if (waiting.has(id)) port.postMessage({ id, input })
      }).catch(error => finish({ error: String(error) }))
    }),
  })
})()
