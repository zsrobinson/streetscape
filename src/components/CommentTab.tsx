import { MessageSquarePlus } from 'lucide-react'

/** Previews of a branch live at <branch>-streetscape.<account>.workers.dev. The real site never shows this. */
const PREVIEW = /^[a-z0-9-]+-streetscape\.[a-z0-9-]+\.workers\.dev$/

/** Opens a GitHub issue that already says which page and design it is about. */
function comment() {
  const place = document.title.includes(' | ') ? document.title.split(' | ')[0] : 'city map'
  const q = new URLSearchParams({
    title: `Preview: ${place}`,
    body: `\n\n---\nPage: ${location.href}\nScreen: ${innerWidth} × ${innerHeight}`,
  })
  window.open(`https://github.com/zsrobinson/streetscape/issues/new?${q}`, '_blank', 'noopener')
}

export function CommentTab() {
  if (!PREVIEW.test(location.hostname)) return null
  return (
    <button
      type="button"
      onClick={comment}
      title="Comment on this page (opens GitHub)"
      aria-label="Comment on this page, opens GitHub"
      className="fixed top-[38%] left-0 z-40 flex size-9 items-center justify-center rounded-r-xl bg-primary text-primary-foreground shadow-md outline-none hover:w-11 focus-visible:ring-3 focus-visible:ring-ring print:hidden pointer-coarse:h-11 motion-safe:transition-[width]"
    >
      <MessageSquarePlus className="size-4.5" aria-hidden />
    </button>
  )
}
