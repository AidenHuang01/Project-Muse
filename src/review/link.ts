export type ReviewLink = { take: string; name: string; score: boolean; ms: number }

export function parseReviewLink(hash: string): ReviewLink | undefined {
  const match = /^#review\/([a-f0-9-]{36})\/(\d{13}-[a-f0-9-]{36}\.json)\/(score|stats)\/(\d{1,6})$/.exec(
    hash,
  )
  if (!match || +match[4] > 601000) return
  return { take: match[1], name: match[2], score: match[3] === 'score', ms: +match[4] }
}
export function reviewUrl(link: ReviewLink) {
  const url = new URL(window.location.pathname, window.location.origin)
  url.hash = ['review', link.take, link.name, link.score ? 'score' : 'stats', String(link.ms)].join('/')
  return url.href
}
