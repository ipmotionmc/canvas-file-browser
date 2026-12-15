export function bounded<T>(request: Promise<T>, signal: AbortSignal, timeout: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const stop = () => {
      clear()
      reject(Error('任务已停止'))
    }
    const timer = setTimeout(() => {
      clear()
      reject(Error('网页响应超时，请在页面加载完成后重试'))
    }, timeout)
    const clear = () => {
      signal.removeEventListener('abort', stop)
      clearTimeout(timer)
    }
    signal.addEventListener('abort', stop, { once: true })
    request.then(
      (value) => {
        clear()
        resolve(value)
      },
      (error) => {
        clear()
        reject(error)
      }
    )
    if (signal.aborted) stop()
  })
}
