import { useLayoutEffect, useRef } from 'react'

export function useEntryFocus() {
  const section=useRef(null)
  const pending=useRef(null)
  // Focus the newly rendered row before the next keystroke can target another input.
  useLayoutEffect(()=>{
    if (!pending.current) return
    const {index,selector}=pending.current
    pending.current=null
    section.current.querySelectorAll('[role=group]')[index]?.querySelector(selector)?.focus()
  })
  function focus(index,selector) {
    pending.current={index,selector}
  }
  return [section,focus]
}
