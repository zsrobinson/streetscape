import { SearchIcon, XIcon } from 'lucide-react'
import { useEffect, useRef, type KeyboardEvent } from 'react'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '@/components/ui/input-group'
import { Kbd } from '@/components/ui/kbd'

interface Props {
  value: string
  onChange(q: string): void
  onKeyDown(e: KeyboardEvent<HTMLInputElement>): void
  onFocus?(): void
  /** true while a list of answers is showing */
  open: boolean
  /** id of the highlighted answer */
  active: string | undefined
  /** take focus on arrival, for screens with a real keyboard */
  eager: boolean
}

export default function SearchBox({ value, onChange, onKeyDown, onFocus, open, active, eager }: Props) {
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (eager) input.current?.focus({ preventScroll: true })
  }, [eager])
  useEffect(() => {
    const key = (e: globalThis.KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && e.target.closest('input, textarea, select, [contenteditable]')
      if ((e.key === '/' && !typing && !e.metaKey && !e.ctrlKey && !e.altKey) || (e.key.toLowerCase() === 'k' && (e.metaKey || e.ctrlKey))) {
        e.preventDefault()
        input.current?.focus()
        input.current?.select()
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [])
  return (
    <InputGroup className="h-11">
      <InputGroupAddon className="pl-3">
        <SearchIcon />
      </InputGroupAddon>
      <InputGroupInput
        ref={input}
        // 16px everywhere: iOS zooms the page when a smaller field takes focus
        className="h-full text-base md:text-base"
        type="text"
        role="combobox"
        aria-label="Search intersections, streets and neighborhoods"
        aria-expanded={open}
        aria-controls="answers"
        aria-autocomplete="list"
        aria-activedescendant={active}
        placeholder="Try charles and north"
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
        enterKeyHint="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKeyDown}
        onFocus={onFocus}
      />
      <InputGroupAddon align="inline-end">
        {value ? (
          <InputGroupButton
            size="icon-sm"
            aria-label="Clear search"
            onClick={() => {
              onChange('')
              input.current?.focus()
            }}
          >
            <XIcon />
          </InputGroupButton>
        ) : (
          <Kbd className="hidden group-focus-within/input-group:hidden! pointer-fine:inline-flex" aria-hidden>
            /
          </Kbd>
        )}
      </InputGroupAddon>
    </InputGroup>
  )
}
