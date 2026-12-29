import { useEffect, useState } from 'react'
import { WifiOff } from 'lucide-react'
import { useT } from '../preferences/i18n'

/** A phone loses the computer when it sleeps, leaves the Wi-Fi or access is turned off. Say so, and go on by itself. */
export function PhoneConnection() {
  const t = useT(), [lost, setLost] = useState(false)
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const change = (event: Event) => {
      clearTimeout(timer)
      if ((event as CustomEvent<boolean>).detail) setLost(false)
      // A short gap, such as unlocking the phone, is not worth a word.
      else timer = setTimeout(() => setLost(true), 2500)
    }
    window.addEventListener('bohu:online', change)
    return () => { clearTimeout(timer); window.removeEventListener('bohu:online', change) }
  }, [])
  return lost ? <div className="phone-lost" role="alert"><WifiOff /><span>{t('连不上电脑，正在重试')}<small>{t('确认电脑没有睡眠、在同一个 Wi-Fi，且「手机访问」已打开。电脑换过网络时，请重新扫码')}</small></span></div> : null
}
