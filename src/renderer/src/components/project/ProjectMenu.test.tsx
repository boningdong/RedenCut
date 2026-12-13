// @vitest-environment jsdom
import { fireEvent, render, screen, cleanup } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ProjectMenu } from './ProjectMenu'
afterEach(cleanup)
it('opens project commands from the name and returns focus on Escape', () => {
  const command = vi.fn()
  render(<ProjectMenu name="Episode" disabled={false} onCommand={command} />)
  const trigger = screen.getByRole('button', { name: /Episode/ })
  trigger.focus()
  fireEvent.click(trigger)
  fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
  expect(document.activeElement).toBe(trigger)
  expect(command).not.toHaveBeenCalled()
  fireEvent.click(trigger)
  fireEvent.click(screen.getByRole('menuitem', { name: 'New Project' }))
  expect(command).toHaveBeenCalledWith('new')
})

it.each([
  ['ArrowUp', 'Close Project'],
  ['ArrowDown', 'New Project'],
])('opens on %s at %s', (key, name) => {
  render(<ProjectMenu name="Episode" disabled={false} onCommand={vi.fn()} />)
  const trigger = screen.getByRole('button')
  fireEvent.keyDown(trigger, { key })
  expect(document.activeElement).toBe(screen.getByRole('menuitem', { name }))
  expect(screen.getByRole('menu').querySelectorAll('kbd')).toHaveLength(5)
})
