import { z } from 'astro/zod'
import { getEmDashCollection, getEmDashEntry, type CollectionFilter } from 'emdash'
import { getContentText } from '@/utils/portableText'
import { postCoverSchema } from '@/utils/postCover'
import type { PostEntry } from '@/utils/types/Post'

export type { PostEntry } from '@/utils/types/Post'

const postSchema = z.object({
  id: z.string(),
  seo: z
    .object({
      title: z.string().nullable(),
      description: z.string().nullable(),
      image: z.string().nullable(),
      canonical: z.string().nullable(),
      noIndex: z.boolean(),
    })
    .nullish(),
  title: z.string(),
  description: z.string(),
  slug: z.string(),
  publishedAt: z.date().nullable(),
  createdAt: z.date(),
  updatedAt: z.date(),
  terms: z.object({
    category: z.array(z.object({ label: z.string(), slug: z.string() })).optional(),
    tag: z.array(z.object({ label: z.string(), slug: z.string() })).optional(),
  }),
  cover: postCoverSchema,
  content: z.array(z.object({ _type: z.string(), _key: z.string() }).loose()),
})

function normalizePost(entry: { id: string; data: unknown }): PostEntry {
  const data = postSchema.parse(entry.data)
  return {
    id: entry.id,
    get body() {
      return getContentText(data.content)
    },
    get readingText() {
      return getContentText(data.content, false)
    },
    data: {
      ...data,
      publishedAt: data.publishedAt ?? data.createdAt,
      hasPublicationDate: data.publishedAt !== null,
      category: data.terms.category?.[0] ?? { label: '其他', slug: 'others' },
      tags: data.terms.tag?.map((term) => term.label) ?? [],
      tagSlugs: data.terms.tag?.map((term) => term.slug) ?? [],
      cover: data.cover?.src,
      seo: data.seo ?? undefined,
    },
  }
}

export async function getPublishedPosts(): Promise<PostEntry[]> {
  const posts: PostEntry[] = []
  let cursor: string | undefined
  do {
    const result = await getEmDashCollection('posts', {
      status: 'published',
      limit: 100,
      cursor,
      orderBy: { published_at: 'desc' },
    })
    if (result.error) throw result.error
    posts.push(...result.entries.map(normalizePost))
    cursor = result.nextCursor
  } while (cursor)
  assertUniquePostSlugs(posts)
  return posts.toSorted(
    (first, second) => second.data.publishedAt.getTime() - first.data.publishedAt.getTime(),
  )
}

export async function getRecentPosts(limit: number, filter: CollectionFilter = {}) {
  const result = await getEmDashCollection('posts', {
    orderBy: { published_at: 'desc' },
    ...filter,
    status: 'published',
    limit,
  })
  if (result.error) throw result.error
  return result.entries.map(normalizePost)
}

export async function getPostBySlug(slug: string) {
  const { entry, error, isPreview } = await getEmDashEntry('posts', slug)
  if (error) throw error
  return entry
    ? { post: normalizePost(entry), edit: entry.edit, rawContent: entry.data.content, isPreview }
    : undefined
}

export async function getPostRecommendations(post: PostEntry) {
  const limit = 3
  const candidateLimit = 12
  const date = post.data.publishedAt.toISOString()
  const getNeighbor = async (direction: 'asc' | 'desc') => {
    const comparison = direction === 'asc' ? 'gt' : 'lt'
    const orderBy = { published_at: direction }
    const [sameDate] = await getRecentPosts(1, {
      orderBy,
      where: { published_at: date, id: { [comparison]: post.data.id } },
    })
    if (sameDate) return sameDate
    const [neighbor] = await getRecentPosts(1, {
      orderBy,
      where: { published_at: { [comparison]: date } },
    })
    return neighbor
  }

  const [adjacent, categoryPosts, taggedPosts] = await Promise.all([
    post.data.hasPublicationDate
      ? Promise.all([getNeighbor('asc'), getNeighbor('desc')]).then(([newer, older]) => ({
          newer,
          older,
        }))
      : getPublishedPosts().then((posts) => getAdjacentPosts(posts, post)),
    getRecentPosts(candidateLimit, { where: { category: post.data.category.slug } }),
    post.data.tagSlugs.length > 0
      ? getRecentPosts(candidateLimit, { where: { tag: post.data.tagSlugs } })
      : [],
  ])
  const candidates = new Map([...categoryPosts, ...taggedPosts].map((entry) => [entry.id, entry]))
  return { ...adjacent, relatedPosts: getRelatedPosts([...candidates.values()], post, limit) }
}

export function getPostSlug(post: PostEntry): string {
  return post.data.slug
}

export function getPostPath(post: PostEntry): string {
  return `/posts/${getPostSlug(post)}`
}

export function getPostTags(post: PostEntry): string[] {
  return [...new Set(post.data.tags?.map((tag) => tag.trim()).filter(Boolean) ?? [])]
}

export function getTagPath(tag: string): string {
  return `/tags/${encodeURIComponent(tag)}`
}

export function getPostUpdatedAt(post: PostEntry): Date {
  return post.data.updatedAt
}

export function getSortedTagStats(posts: PostEntry[]): Array<[string, number]> {
  const tagStats = new Map<string, number>()

  for (const post of posts) {
    for (const tag of getPostTags(post)) {
      tagStats.set(tag, (tagStats.get(tag) ?? 0) + 1)
    }
  }

  return [...tagStats.entries()].toSorted((left, right) => {
    if (right[1] !== left[1]) {
      return right[1] - left[1]
    }

    return left[0].localeCompare(right[0], 'zh-CN')
  })
}

function getAdjacentPosts(
  posts: PostEntry[],
  current: PostEntry,
): {
  newer?: PostEntry
  older?: PostEntry
} {
  const currentIndex = posts.findIndex((post) => post.id === current.id)

  if (currentIndex === -1) {
    return {}
  }

  return {
    newer: currentIndex > 0 ? posts[currentIndex - 1] : undefined,
    older: currentIndex < posts.length - 1 ? posts[currentIndex + 1] : undefined,
  }
}

function getRelatedPosts(posts: PostEntry[], current: PostEntry, limit = 3): PostEntry[] {
  const currentTags = new Set(getPostTags(current))

  return posts
    .filter((post) => post.id !== current.id)
    .map((post) => {
      const sharedTags = getPostTags(post).filter((tag) => currentTags.has(tag)).length
      const sameCategory = post.data.category.slug === current.data.category.slug ? 1 : 0
      const score = sharedTags * 2 + sameCategory

      return { post, score }
    })
    .filter((item) => item.score > 0)
    .toSorted((left, right) => {
      if (right.score !== left.score) {
        return right.score - left.score
      }

      return right.post.data.publishedAt.getTime() - left.post.data.publishedAt.getTime()
    })
    .slice(0, limit)
    .map((item) => item.post)
}

export function getSortedCategoryStats(
  posts: PostEntry[],
): Array<[PostEntry['data']['category'], number]> {
  const categoryStats = new Map<string, [PostEntry['data']['category'], number]>()

  for (const post of posts) {
    const category = post.data.category
    const existing = categoryStats.get(category.slug)
    if (existing) existing[1] += 1
    else categoryStats.set(category.slug, [category, 1])
  }

  return [...categoryStats.values()].toSorted(
    (left, right) => right[1] - left[1] || left[0].label.localeCompare(right[0].label, 'zh-CN'),
  )
}

function assertUniquePostSlugs(posts: PostEntry[]): void {
  const slugToPostIdMap = new Map<string, string>()

  for (const post of posts) {
    const duplicatePostId = slugToPostIdMap.get(post.data.slug)

    if (duplicatePostId) {
      throw new Error(
        `Duplicate post slug "${post.data.slug}" found in "${duplicatePostId}" and "${post.id}". Please keep slugs unique.`,
      )
    }

    slugToPostIdMap.set(post.data.slug, post.id)
  }
}
