import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

const racePicker = (page: Page) => page.getByRole('combobox', { name: 'Select race' })
const timeline = (page: Page) => page.getByRole('slider')
const status = (page: Page) => page.getByTestId('a11y-status')

test('a link opens its race at its playback time with its driver selected', async ({ page }) => {
  await page.goto('/?race=austin-2025&t=1834&driver=VER')
  await expect(racePicker(page)).toContainText('2025 · United States Grand Prix')
  await expect(timeline(page)).toHaveValue('1834')
  await expect(status(page)).toContainText('Driver VER selected')
})

test('a link with bad values falls back to the defaults without an error', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })

  await page.goto('/')
  const latest = await racePicker(page).innerText()

  // The time and driver belong to the unknown race, so they are ignored with it.
  await page.goto('/?race=atlantis-2025&t=1834&driver=VER')
  await expect(racePicker(page)).toContainText(latest)
  await expect(timeline(page)).toHaveValue('0')
  await expect(status(page)).toContainText('No driver selected')

  for (const time of ['soon', '-5', '999999']) {
    await page.goto(`/?race=austin-2025&t=${time}&driver=XXX`)
    await expect(racePicker(page)).toContainText('2025 · United States Grand Prix')
    await expect(timeline(page)).toHaveValue('0')
    await expect(status(page)).toContainText('No driver selected')
  }
  expect(errors).toEqual([])
})

test('a link to a race without a replay opens the latest race and says why', async ({ page }) => {
  await page.goto('/?race=monte-carlo-2026&t=1834&driver=VER')
  const notice = page.getByText('Monaco Grand Prix 2026 has no replay')
  await expect(notice).toBeVisible()
  await expect(racePicker(page)).toContainText('2026 · Abu Dhabi Grand Prix')
  await expect(timeline(page)).toHaveValue('0')
  await expect(status(page)).toContainText('No driver selected')

  await page.getByRole('button', { name: 'Dismiss notice' }).click()
  await expect(notice).toHaveCount(0)
})

test('the address bar follows the race and driver without adding history', async ({ page }) => {
  await page.goto('/?race=austin-2025&t=1834&driver=VER')
  await expect(page).toHaveURL('/?race=austin-2025&driver=VER')
  const entries = await page.evaluate(() => history.length)

  await page.locator('[data-driver-marker="NOR"]').dispatchEvent('click')
  await expect(page).toHaveURL('/?race=austin-2025&driver=NOR')

  await racePicker(page).click()
  await page.getByRole('option', { name: /2025 · Australian Grand Prix/ }).click()
  await expect(page).toHaveURL('/?race=melbourne-2025')
  await expect(timeline(page)).toHaveValue('0')

  await page.getByRole('button', { name: 'Play replay' }).click()
  await expect(timeline(page)).not.toHaveValue('0')
  await expect(page).toHaveURL('/?race=melbourne-2025')
  expect(await page.evaluate(() => history.length)).toBe(entries)
})

for (const [name, viewport] of [
  ['desktop', { width: 1440, height: 900 }],
  ['a phone', { width: 390, height: 844 }],
] as const) {
  test(`Copy link includes the playback time on ${name}`, async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await page.setViewportSize(viewport)
    await page.goto('/?race=austin-2025&driver=VER')
    await timeline(page).fill('1834.5')

    await page.getByRole('button', { name: 'Copy link' }).click()
    await expect(page.getByRole('status').filter({ hasText: 'Link copied' })).toBeAttached()
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      'http://127.0.0.1:4173/?race=austin-2025&t=1834&driver=VER',
    )
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      viewport.width,
    )
  })
}

test('Copy link says so when the browser blocks the clipboard', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: undefined })
  })
  await page.goto('/?race=austin-2025')
  await page.getByRole('button', { name: 'Copy link' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Copy failed' })).toBeAttached()
})
