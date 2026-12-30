import { expect, it } from 'vitest'
import { paneOrder, swapPanes } from './PaneGrip'

it('keeps valid arrangements and rejects duplicated or hidden panes', () => {
  expect(paneOrder('All', ['CE', 'PE', 'INDEX'])).toEqual(['CE', 'PE', 'INDEX'])
  expect(paneOrder('All', ['CE', 'CE', 'INDEX'])).toEqual(['PE', 'INDEX', 'CE'])
  expect(paneOrder('Stack CE', ['PE', 'INDEX'])).toEqual(['INDEX', 'CE'])
  expect(paneOrder('Put', null)).toEqual(['PE', 'INDEX'])
})
it('exchanges only the two visible charts and leaves defaults intact', () => {
  const order = paneOrder('All', [])
  const moved = swapPanes(order, 'INDEX', 'CE')
  expect(moved).toEqual(['PE', 'CE', 'INDEX'])
  expect(swapPanes(moved, 'INDEX', 'CE')).toEqual(order)
  expect(swapPanes(['INDEX', 'CE'], 'CE', 'PE')).toEqual(['INDEX', 'CE'])
})
