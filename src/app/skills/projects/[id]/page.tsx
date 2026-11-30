import { notFound, redirect } from 'next/navigation'
import { auth } from '@/auth'
import { prisma } from '@/lib/prisma'
import ProjectDetailClient from './ProjectDetailClient'

export const dynamic = 'force-dynamic'

interface Props {
  params: { id: string }
}

interface ProjectTask {
  id: string
  text: string
  done: boolean
  priority: 1 | 2 | 3 | 4
  category: string
}

interface ProjectSpecs {
  year?: string
  make?: string
  model?: string
  engine?: string
  goal?: string
  currentStatus?: string[]
}

export async function generateMetadata({ params }: Props) {
  try {
    const p = await (prisma as any).project.findUnique({
      where: { id: params.id },
      select: { title: true, desc: true },
    })
    if (p) {
      const description = (p.desc as string) || 'A project by Garret Perez.'
      return {
        title: `${p.title} | Garret's World`,
        description,
        openGraph: { title: p.title as string, description },
      }
    }
  } catch { /* DB not configured */ }
  return { title: "Project | Garret's World" }
}

export default async function ProjectDetailPage({ params }: Props) {
  const session = await auth()
  const isAdmin = session?.user?.role === 'ADMIN'

  let project: {
    id: string
    icon: string
    title: string
    desc: string
    status: string
    progress: number
    images: string
    tasks: string
    specs: string
  } | null = null

  try {
    project = await (prisma as any).project.findUnique({
      where: { id: params.id },
    })
  } catch {
    // DB not configured
  }

  if (!project) notFound()

  // Projects that are built-in apps on this site (e.g. /apps/medal-maker) open the app itself
  // instead of the overview — iframing our own site would just nest the whole layout.
  const appHref = (project as { href?: string }).href ?? ''
  if (appHref.startsWith('/apps/')) redirect(appHref)

  const tasks: ProjectTask[] = (() => {
    try { return JSON.parse(project.tasks) as ProjectTask[] } catch { return [] }
  })()

  const images: string[] = (() => {
    try { return JSON.parse(project.images) as string[] } catch { return [] }
  })()

  const specs: ProjectSpecs = (() => {
    try { return JSON.parse(project.specs) as ProjectSpecs } catch { return {} }
  })()

  const total = tasks.length
  const done = tasks.filter((t) => t.done).length
  const progress = total > 0 ? Math.round((done / total) * 100) : project.progress

  return (
    <ProjectDetailClient
      project={{
        id: project.id,
        icon: project.icon,
        title: project.title,
        desc: project.desc,
        status: project.status,
        progress,
        href: (project as { href?: string }).href ?? '',
      }}
      tasks={tasks}
      images={images}
      specs={specs}
      isAdmin={isAdmin}
    />
  )
}
