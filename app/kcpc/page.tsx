import type { Metadata } from 'next'
import KcpcFrame from '@/components/KcpcFrame'

export const metadata: Metadata = {
  title: 'KCPC Explorer | Graph Data Intelligence Lab',
  description: '运行 KCL-QKC，交互式查看多个重叠社区及 BioGRID Mouse 基因标签。',
  robots: { index: false },
}

export default function KcpcPage() {
  return <KcpcFrame />
}
