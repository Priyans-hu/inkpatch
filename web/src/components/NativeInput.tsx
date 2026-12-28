import { useEffect, useRef, type InputHTMLAttributes } from 'react'
import { cn } from '@/lib/utils'

/** Reports the native `change` event, so a colour drag or half-typed number is not an edit yet. */
export function NativeInput({ value, onCommit, className, ...props }:
  Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> & { value: string | number; onCommit: (value: string) => void }) {
  const ref = useRef<HTMLInputElement>(null)
  const commit = useRef(onCommit)
  useEffect(() => { commit.current = onCommit })
  useEffect(() => {
    const node = ref.current!
    const listener = () => commit.current(node.value)
    node.addEventListener('change', listener)
    return () => node.removeEventListener('change', listener)
  }, [])
  useEffect(() => { ref.current!.value = String(value) }, [value])
  return <input ref={ref} defaultValue={value} className={cn(props.type === 'color' && 'h-8 w-9 cursor-pointer rounded-md border bg-background p-0.5', className)} {...props} />
}
