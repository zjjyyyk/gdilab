'use client'

import { useEffect, useRef, useState } from 'react'
import { getAssetPath } from '@/lib/utils'

export default function KcpcFrame() {
  const frame = useRef<HTMLIFrameElement>(null)
  const [height, setHeight] = useState(640)

  useEffect(() => {
    const resize = (event: MessageEvent) => {
      if (event.origin !== window.location.origin || event.source !== frame.current?.contentWindow) return
      if (event.data?.type !== 'kcpc:resize' || !Number.isFinite(event.data.height)) return
      setHeight(Math.max(640, Math.min(5000, Math.ceil(event.data.height))))
    }
    window.addEventListener('message', resize)
    return () => window.removeEventListener('message', resize)
  }, [])

  return (
    <iframe
      ref={frame}
      src={getAssetPath('/kcpc-app/index.html')}
      title="KCPC 社区分析"
      style={{ width: '100%', height, border: 0, display: 'block', background: '#f3f6f8' }}
    />
  )
}
