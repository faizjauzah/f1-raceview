import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

const picker = (page: Page) => page.getByRole('combobox', { name: 'Select race' })
const search = (page: Page) => page.getByRole('combobox', { name: 'Search races' })
const options = (page: Page) => page.getByRole('option')

test('the race search filters the list and Enter opens the match', async ({ page }) => {
  await page.goto('/?race=austin-2025')
  await expect(picker(page)).toContainText('2025 · United States Grand Prix')

  await picker(page).click()
  await expect(search(page)).toBeFocused()
  // Letters and spaces belong to the field, not to the replay's shortcuts.
  await page.keyboard.type('sao paulo')
  await expect(options(page)).toHaveCount(2)
  await expect(options(page).first()).toContainText('Round 20 · Interlagos')
  await page.keyboard.type(' 2025')
  await expect(options(page)).toHaveCount(1)
  await page.keyboard.press('Enter')
  await expect(picker(page)).toContainText('2025 · São Paulo Grand Prix')
  await expect(page).toHaveURL('/?race=interlagos-2025')
  await expect(page.getByRole('button', { name: 'Play replay' })).toBeVisible()

  // The next search starts empty.
  await expect(search(page)).toHaveCount(0)
  await picker(page).click()
  await expect(search(page)).toHaveValue('')
  await expect(options(page)).toHaveCount(50)
})

test('the race search says when nothing matches, and Escape keeps the race', async ({ page }) => {
  await page.goto('/?race=austin-2025')
  await picker(page).click()
  await search(page).fill('atlantis')
  await expect(page.getByText('No races found')).toBeVisible()
  await expect(options(page)).toHaveCount(0)

  await page.keyboard.press('Escape')
  await expect(search(page)).toHaveCount(0)
  await expect(picker(page)).toContainText('2025 · United States Grand Prix')
})

test('the race search finds a race without a replay but does not open it', async ({ page }) => {
  await page.goto('/?race=austin-2025')
  await picker(page).click()
  await search(page).fill('monaco 2026')
  await expect(options(page)).toHaveCount(1)
  await expect(options(page)).toContainText('No replay')
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL('/?race=austin-2025')
})
