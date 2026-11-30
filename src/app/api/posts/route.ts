import { NextResponse } from 'next/server'
import { auth } from '@/auth'
import { prisma } from '@/lib/prisma'
import { SKILL_ENUMS } from '@/lib/skills'
import { getXpAmount } from '@/lib/award-xp'
import { checkBadges } from '@/lib/badges'
import { mirrorXpToAdmin } from '@/lib/admin-xp'
import { SkillType } from '@prisma/client'

export async function POST(req: Request) {
  const session = await auth()
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    const { skill, title, body, imageUrl } = await req.json()

    if (typeof title !== 'string' || typeof body !== 'string') {
      return NextResponse.json({ error: 'Missing required fields.' }, { status: 400 })
    }
    if (body.length > 10_000) {
      return NextResponse.json({ error: 'Post is too long (10,000 characters max).' }, { status: 400 })
    }
    // only https links or small embedded images — never javascript:/data:text URLs
    if (imageUrl && !(typeof imageUrl === 'string' && (/^https:\/\//.test(imageUrl) || (/^data:image\/(png|jpe?g|gif|webp);base64,/.test(imageUrl) && imageUrl.length < 2_800_000)))) {
      return NextResponse.json({ error: 'Invalid image.' }, { status: 400 })
    }
    if (!skill || !title?.trim() || !body?.trim()) {
      return NextResponse.json({ error: 'Missing required fields.' }, { status: 400 })
    }
    if (!SKILL_ENUMS.includes(skill)) {
      return NextResponse.json({ error: 'Invalid skill.' }, { status: 400 })
    }

    const xpAmount = await getXpAmount('POST_CREATE')

    const noXp = !!session.user.superAdmin // super admins post but never earn XP
    const ops: any[] = [
      prisma.post.create({
        data: {
          userId: session.user.id,
          skill: skill as SkillType,
          title: title.trim().slice(0, 120),
          body: body.trim(),
          ...(imageUrl ? { imageUrl } : {}),
        },
      }),
    ]
    if (!noXp) ops.push(
      prisma.userSkill.upsert({
        where: { userId_skill: { userId: session.user.id, skill: skill as SkillType } },
        create: { userId: session.user.id, skill: skill as SkillType, xp: xpAmount },
        update: { xp: { increment: xpAmount } },
      })
    )
    await prisma.$transaction(ops)

    if (!noXp) {
      await checkBadges(session.user.id, 'post')
      await mirrorXpToAdmin(skill as SkillType, xpAmount, session.user.id)
    }

    return NextResponse.json({ success: true, xpAwarded: noXp ? 0 : xpAmount })
  } catch (error) {
    console.error('Post error:', error)
    return NextResponse.json({ error: 'Failed to create post.' }, { status: 500 })
  }
}
