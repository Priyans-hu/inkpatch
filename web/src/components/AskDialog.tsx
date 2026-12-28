import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { useStore, type State } from '@/lib/store'

function Question({ ask }: { ask: NonNullable<State['ask']> }) {
  const [value, setValue] = useState('')
  return (
    <Dialog open onOpenChange={open => !open && ask.done(null)}>
      <DialogContent aria-describedby={ask.body ? undefined : ''}>
        <form className="contents" onSubmit={e => { e.preventDefault(); if (!ask.password || value) ask.done(value) }}>
          <DialogHeader>
            <DialogTitle>{ask.title}</DialogTitle>
            {ask.body && <DialogDescription>{ask.body}</DialogDescription>}
          </DialogHeader>
          {ask.password && <Input type="password" autoFocus data-testid="ask-password-input" value={value} onChange={e => setValue(e.target.value)} />}
          <DialogFooter>
            <Button type="button" variant="outline" data-testid="ask-cancel" onClick={() => ask.done(null)}>Cancel</Button>
            <Button type="submit" data-testid="ask-confirm">{ask.confirm ?? 'OK'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function AskDialog() {
  const ask = useStore(s => s.ask)
  return ask && <Question key={ask.title} ask={ask} />
}
