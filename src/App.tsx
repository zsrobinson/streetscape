import { lazy, Suspense } from 'react'
import { Toaster } from '@/components/ui/sonner'
import { TooltipProvider } from '@/components/ui/tooltip'
import { CommentTab } from '@/components/CommentTab'
import { Spinner } from '@/components/ui/spinner'
import { useSlug } from '@/lib/route'

const Explore = lazy(() => import('@/features/explore/Explore'))
const Editor = lazy(() => import('@/features/editor/Editor'))

export default function App() {
  const slug = useSlug()
  return (
    <TooltipProvider>
      <Suspense
        fallback={
          <div className="grid h-full place-items-center">
            <Spinner className="size-6 text-leaf" />
          </div>
        }
      >
        {slug ? <Editor key={slug} slug={slug} /> : <Explore />}
      </Suspense>
      <CommentTab />
      <Toaster position="bottom-center" />
    </TooltipProvider>
  )
}
