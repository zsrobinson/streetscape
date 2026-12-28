import { toast } from 'sonner'

/** A short message. It sits over the map, clear of the panel and the tools. */
export const say = (text: string, action?: { label: string; onClick: () => void }) =>
  void toast(text, matchMedia('(min-width: 1024px)').matches ? { action, style: { translate: '-196px -56px' } } : { action, position: 'top-center', style: { translate: '0 104px' } })
