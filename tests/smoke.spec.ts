import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

async function pickRace(page: Page, name: RegExp) {
  await page.locator('[aria-label="Select race"]').click()
  await page.getByRole('option', { name }).click()
}

/** Picks a race and waits until it is on the screen. */
async function selectRace(page: Page, name: RegExp) {
  await pickRace(page, name)
  // The closing list still names every circuit, and the race before it stays until the new one loads.
  await expect(page.locator('[data-slot="race-popup"]')).toHaveCount(0)
  await expect(page.getByTestId('loading')).toHaveCount(0)
}

async function seek(page: Page, seconds: number) {
  const slider = page.getByRole('slider')
  await slider.focus()
  await slider.fill(String(seconds))
}

/** The mean red, green and blue of a part of the screen, from 0 to 255. */
async function meanColor(page: Page, area: [x: number, y: number, width: number, height: number]) {
  const image = (await page.screenshot()).toString('base64')
  return page.evaluate(
    async ([source, part]) => {
      const picture = new Image()
      picture.src = `data:image/png;base64,${source}`
      await picture.decode()
      const canvas = document.createElement('canvas')
      canvas.width = picture.width
      canvas.height = picture.height
      const context = canvas.getContext('2d')!
      context.drawImage(picture, 0, 0)
      const { data } = context.getImageData(...part)
      return [0, 1, 2].map(
        (channel) => data.reduce((sum, value, index) => (index % 4 === channel ? sum + value : sum), 0) / (data.length / 4),
      )
    },
    [image, area] as const,
  )
}

test('loads, plays, and seeks to an event without runtime errors', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })

  await page.goto('/')
  await expect(page.getByText('RACEVIEW')).toBeVisible()
  await expect(page.locator('canvas')).toBeVisible()

  await page.keyboard.press('Tab')
  const skipLink = page.getByRole('link', { name: 'Skip to content' })
  await expect(skipLink).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.locator('#main')).toBeFocused()

  await selectRace(page, /2025 · Australian Grand Prix/)
  await expect(page.getByRole('combobox', { name: 'Select race' })).toHaveText(
    /2025 · Australian Grand Prix/,
  )

  await page.locator('[data-driver-marker="NOR"]').dispatchEvent('click')
  await expect(page.getByTestId('a11y-status')).toContainText('Driver NOR selected')
  // Shortcuts are ignored while the race select has focus, as designed.
  await page.getByRole('region', { name: /3D race track/ }).focus()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('a11y-status')).toContainText('No driver selected')

  await selectRace(page, /2024 · Bahrain Grand Prix/)
  await expect(page.getByRole('combobox', { name: 'Select race' })).toHaveText(
    /2024 · Bahrain Grand Prix/,
  )
  await expect(page.getByText('Sakhir')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByText('VER', { exact: true }).first()).toBeVisible()

  const playBox = await page.getByRole('button', { name: 'Play replay' }).boundingBox()
  expect(playBox?.height ?? 0).toBeGreaterThanOrEqual(44)
  const trackBox = await page.locator('[data-slot="slider-track"]').boundingBox()
  expect(trackBox?.height ?? 0).toBeGreaterThanOrEqual(8)

  const viewport = page.getByRole('region', { name: /3D race track/ })
  await viewport.focus()
  await expect(viewport).toBeFocused()
  await page.keyboard.press('Space')
  await expect(page.getByRole('button', { name: 'Pause replay' })).toBeVisible()
  await page.keyboard.press('Space')
  await expect(page.getByRole('button', { name: 'Play replay' })).toBeVisible()

  await page.keyboard.press('ArrowDown')
  await expect(page.getByTestId('a11y-status')).toContainText('Driver VER selected')
  await page.keyboard.press('ArrowRight')
  await expect(page.getByTestId('a11y-status')).toContainText('Overtake on lap')
  await expect(page.getByText('Selected driver only')).toBeVisible()
  const timing = page.getByRole('complementary', { name: 'Live timing' })
  await expect(timing.getByRole('button', { name: /SAR/ })).toBeInViewport()

  await page.getByRole('button', { name: 'Play replay' }).click()
  await page.waitForTimeout(600)
  await expect(page.getByRole('button', { name: 'Pause replay' })).toBeVisible()
  await page.keyboard.press('Space')
  await expect(page.getByRole('button', { name: 'Play replay' })).toBeVisible()
  await page.keyboard.press('Space')
  await expect(page.getByRole('button', { name: 'Pause replay' })).toBeVisible()
  await page.getByRole('button', { name: 'Pause replay' }).click()

  await page.getByRole('button', { name: 'Top-down view' }).click()
  await page.getByRole('button', { name: 'Free view' }).click()

  const firstEvent = page.locator('button').filter({ hasText: / passed / }).first()
  await expect(firstEvent).toBeVisible()
  await firstEvent.click()
  await expect(page.getByRole('button', { name: 'Play replay' })).toBeVisible()
  await expect(page.getByText(/LAP \d+ ·/).first()).toBeVisible()

  const search = page.getByRole('searchbox', { name: 'Search events by driver' })
  await search.fill('Leclerc')
  await expect(page.getByRole('button', { name: /PER P\d+ passed LEC/ }).first()).toBeVisible()
  await expect(page.getByRole('button', { name: /PER P\d+ passed RUS/ })).toHaveCount(0)
  await search.fill('')

  const selectedOnly = page.getByRole('switch')
  await selectedOnly.click()
  await expect(page.getByText(/PER P\d+ passed RUS/)).toHaveCount(0)
  await selectedOnly.click()

  // Bahrain 2024 has no stop durations: the stop slot holds a dash, the
  // pit lane duration is still shown, and the banner leaves the stop out.
  await page.getByRole('button', { name: 'Pit stops' }).click()
  const firstPit = page.locator('button').filter({ hasText: /pit lane/ }).first()
  await expect(firstPit).toContainText(/—\s*stop/i)
  await expect(firstPit).toContainText(/pit lane \d+\.\ds/)
  await firstPit.click()
  await expect(page.getByText(/^LAP \d+ · PIT · pit lane \d+\.\ds$/)).toBeVisible()
  await page.getByRole('button', { name: /^All \d+$/ }).click()

  const sliderTrack = page.locator('[data-slot="slider-track"]')
  const box = await sliderTrack.boundingBox()
  if (box) {
    await sliderTrack.click({ position: { x: box.width * 0.42, y: box.height / 2 } })
  }
  await page.waitForTimeout(400)
  await page.getByRole('button', { name: 'Follow selected driver' }).click()
  await expect(page.getByTestId('car-telemetry')).toBeVisible()
  await expect(page.getByTestId('car-telemetry')).toContainText('km/h')
  await expect(page.getByTestId('car-speed')).toHaveText(/^\d+$/)
  await expect(page.getByTestId('car-gear')).toHaveText(/^(\d|N)$/)
  await page.screenshot({ path: 'test-results/follow-telemetry.png', fullPage: true })
  await page.waitForTimeout(400)
  await page.getByRole('button', { name: 'Free view' }).click()
  await expect(page.getByTestId('car-telemetry')).toHaveCount(0)

  await page.getByRole('button', { name: 'Collapse live timing' }).click()
  const expandTiming = page.getByRole('button', { name: 'Expand live timing' })
  await expect(expandTiming).toBeVisible()
  await expect(expandTiming).toBeFocused()
  await expandTiming.click()
  await expect(page.getByRole('button', { name: 'Collapse live timing' })).toBeFocused()

  await page.getByRole('button', { name: 'Collapse events' }).click()
  const expandEvents = page.getByRole('button', { name: 'Expand events' })
  await expect(expandEvents).toBeVisible()
  await expect(expandEvents).toBeFocused()
  await expandEvents.click()
  await expect(page.getByRole('button', { name: 'Collapse events' })).toBeFocused()

  await page.screenshot({ path: 'test-results/raceview.png', fullPage: true })
  expect(errors).toEqual([])
})

test('driver and event lists support arrow keys', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('combobox', { name: 'Select race' })).toHaveText(/Grand Prix/)
  await selectRace(page, /2024 · Bahrain Grand Prix/)
  await expect(page.getByText('VER', { exact: true }).first()).toBeVisible()

  const verRow = page.getByRole('button', { name: /VER/ }).first()
  await verRow.focus()
  await page.keyboard.press('ArrowDown')
  await expect(page.getByTestId('a11y-status')).toContainText('Driver LEC selected')

  const firstEvent = page.locator('button').filter({ hasText: / passed / }).first()
  await firstEvent.focus()
  await page.keyboard.press('ArrowDown')
  await expect(page.getByTestId('a11y-status')).toContainText('Driver PER selected')
})

test('seeks to 15 seconds before an overtake', async ({ page }) => {
  await page.goto('/')
  await selectRace(page, /2024 · Bahrain Grand Prix/)
  await expect(page.getByText('Sakhir')).toBeVisible({ timeout: 30_000 })

  const overtake = page.locator('button').filter({ hasText: / passed / }).last()
  const [minutes, seconds] = (await overtake.innerText()).match(/\d+:\d+/)![0].split(':').map(Number)
  await overtake.click()
  const target = minutes * 60 + seconds - 15
  const clock = [Math.floor(target / 3600), Math.floor(target / 60) % 60, target % 60]
    .map((part) => String(part).padStart(2, '0'))
    .join(':')
  await expect(page.getByTestId('playback-bar')).toContainText(clock)
  await expect(page.getByRole('button', { name: 'Play replay' })).toBeVisible()

  // Following a battle keeps the rival bright and puts the two labels on opposite sides.
  const [, driver, rival] = (await overtake.innerText()).match(/([A-Z]{3})\s+P\d+\s+passed\s+([A-Z]{3})/)!
  await page.getByRole('button', { name: 'Follow selected driver' }).click()
  const rivalLabel = page.locator(`[data-driver-marker="${rival}"]`)
  await expect(rivalLabel).toHaveCSS('opacity', '1')
  await expect(rivalLabel).toHaveCSS('translate', '58px')
  const driverLabel = page.locator(`[data-driver-marker="${driver}"]`)
  await expect(driverLabel).toHaveCSS('translate', '-58px')
  // Let the chase camera settle behind the car, then keep a picture of the battle.
  await page.waitForTimeout(2000)
  await expect(driverLabel).toBeInViewport()
  await expect(rivalLabel).toBeInViewport()
  await page.screenshot({ path: 'test-results/chase-battle.png' })
})

test('shows retirements where the car stopped', async ({ page }) => {
  await page.goto('/')
  await selectRace(page, /2025 · Australian Grand Prix/)
  await page.getByRole('button', { name: 'Retired 6', exact: true }).click()
  const events = page.getByRole('complementary', { name: 'Events' })
  await expect(events.getByText('6 events')).toBeVisible()
  await expect(events.getByRole('button', { name: /HAD OUT at the start/ })).toBeVisible()

  // Alonso's last completed lap ends at 55:44; the car stops on the next one.
  const alonso = events.getByRole('button', { name: /ALO OUT from P\d+ · Lap 33/ })
  await expect(alonso).toContainText('56:22')
  await alonso.click()
  await expect(page.getByTestId('a11y-status')).toContainText('Retirement on lap 33')
  await expect(page.getByTestId('playback-bar')).toContainText('00:56:19')
  await expect(page.getByText('LAP 33 · RETIRED')).toBeVisible()
  await expect(page.locator('[data-driver-marker="ALO"]')).toHaveCSS('opacity', '1')

  // Bortoleto stops, then drives again: only the later stop is the retirement.
  await selectRace(page, /2025 · British Grand Prix/)
  await expect(events.getByRole('button', { name: /BOR OUT/ })).not.toContainText('07:01')
})

test('a pit stop shows the tyres that came off and went on, or the same tyres', async ({ page }) => {
  await page.goto('/?race=melbourne-2025')
  await page.getByRole('button', { name: /^Pit stops/ }).click()
  await page.getByRole('searchbox', { name: 'Search events by driver' }).fill('VER')
  const stop = (lap: number) =>
    page.getByRole('button', { name: new RegExp(`VER.*pit lane.*Lap ${lap}$`) })
  await expect(stop(34)).toContainText(/I\s*→\s*M/)
  await expect(stop(46)).toContainText(/M\s*→\s*I/)
  // Lap 2 was behind the safety car, through the pit lane.
  await expect(stop(2)).toContainText('same tyres')
  await expect(stop(2)).not.toContainText('→')

  // The timing tower changes the tyre at the same stop, which ends at 3522.9 s.
  const row = page.locator('button').filter({ has: page.getByTestId('time-VER') })
  await seek(page, 3515)
  await expect(row.getByTitle('Intermediate')).toBeVisible()
  await seek(page, 3530)
  await expect(row.getByTitle('Medium')).toBeVisible()
})

test('shows the interval or the gap in the timing tower', async ({ page }) => {
  await page.goto('/')
  await selectRace(page, /2025 · British Grand Prix/)
  await expect(page.getByText('Silverstone').first()).toBeVisible({ timeout: 30_000 })
  const time = (code: string) => page.getByTestId(`time-${code}`)

  // Future retirements are not given away at the start.
  await expect(time('HAD')).not.toHaveText('Out')

  await seek(page, 1290)
  await expect(time('PIA')).toHaveText('In pit')

  // The official feed has NOR 3.2 s and HUL 1.2 s behind the car ahead here, and HUL 10.0 s off the lead.
  await seek(page, 2918)
  await expect(time('PIA')).toHaveText('Interval')
  await expect(time('NOR')).toHaveText(/^\+3\.[0-4]$/)
  await expect(time('HUL')).toHaveText(/^\+1\.[0-4]$/)
  await expect(time('HAD')).toHaveText('Out')

  await page.getByRole('button', { name: 'Gap', exact: true }).click()
  await expect(time('PIA')).toHaveText('Leader')
  await expect(time('HUL')).toHaveText(/^\+(9\.[89]|10\.[0-2])$/)

  // The choice survives a reload, and a lapped car shows laps.
  await page.reload()
  await selectRace(page, /2025 · British Grand Prix/)
  await expect(page.getByText('Silverstone').first()).toBeVisible({ timeout: 30_000 })
  await expect(page.getByRole('button', { name: 'Gap', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await seek(page, 5777)
  await expect(time('TSU')).toHaveText('+1 lap')

  // Times mean nothing while the race is stopped.
  await selectRace(page, /2026 · Italian Grand Prix/)
  await expect(page.getByText('Monza').first()).toBeVisible({ timeout: 30_000 })
  await seek(page, 300)
  await expect(page.locator('[data-testid^="time-"]').filter({ hasText: '—' }).first()).toBeVisible()
  await expect(page.locator('[data-testid^="time-"]').filter({ hasText: '+' })).toHaveCount(0)
})

test('switches race and loads Monaco', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })

  await page.goto('/')
  await expect(page.getByRole('combobox', { name: 'Select race' })).toHaveText(/Grand Prix/)
  await selectRace(page, /2024 · Monaco Grand Prix/)
  await expect(page.getByRole('combobox', { name: 'Select race' })).toHaveText(
    /2024 · Monaco Grand Prix/,
  )
  await expect(page.getByText('Monte Carlo')).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('canvas')).toBeVisible()
  await page.waitForTimeout(500)
  await page.screenshot({ path: 'test-results/monaco.png', fullPage: true })

  await selectRace(page, /2024 · Belgian Grand Prix/)
  await expect(page.getByRole('combobox', { name: 'Select race' })).toHaveText(
    /2024 · Belgian Grand Prix/,
  )
  await expect(page.getByText('Spa-Francorchamps')).toBeVisible({ timeout: 30_000 })
  await page.waitForTimeout(500)
  await page.screenshot({ path: 'test-results/spa.png', fullPage: true })
  expect(errors).toEqual([])
})

test('warns about faulty race data and lets the viewer dismiss it', async ({ page }) => {
  await page.goto('/')
  await selectRace(page, /2025 · Australian Grand Prix/)
  await expect(page.getByText('Data warning', { exact: true })).toHaveCount(0)

  await page.locator('[aria-label="Select race"]').click()
  const faulty = page.getByRole('option', {
    name: /2026 · Hungarian Grand Prix \(data warning\)/,
  })
  await expect(faulty).toBeVisible()
  await faulty.click()
  await expect(page.getByText('Track shape is unreliable')).toBeVisible()
  await expect(page.getByText('Car positions jump')).toBeVisible()

  await page.getByRole('button', { name: 'Dismiss data warning' }).click()
  await expect(page.getByText('Data warning', { exact: true })).toHaveCount(0)
})

test('lists a race without a replay with the reason, but does not open it', async ({ page }) => {
  await page.goto('/')
  await page.locator('[aria-label="Select race"]').click()
  const monaco = page.getByRole('option', { name: /2026 · Monaco Grand Prix/ })
  await monaco.scrollIntoViewIfNeeded()
  await expect(monaco).toContainText('No replay: the source has no car positions after the first minutes')
  await expect(monaco).toHaveAttribute('aria-disabled', 'true')
})

test('shows outstanding penalties and the fastest lap in the timing tower', async ({ page }) => {
  await page.goto('/')
  await selectRace(page, /2026 · United States Grand Prix/)
  await expect(page.getByText('Austin').first()).toBeVisible({ timeout: 30_000 })
  const timing = page.getByRole('complementary', { name: 'Live timing' })
  const penalty = timing.getByTestId('penalty-RUS')

  // RUS is given 5 s at 826 s and serves it at a stop at 2366 s.
  await seek(page, 800)
  await expect(penalty).toHaveCount(0)
  await seek(page, 900)
  await expect(penalty).toHaveText(/^\+5s,/)
  await expect(timing.getByRole('button', { name: /RUS.*5s time penalty outstanding/ })).toBeVisible()
  await seek(page, 2400)
  await expect(penalty).toHaveCount(0)

  // LEC takes the fastest lap from HAM at 4176 s.
  await seek(page, 4100)
  await expect(timing.getByTestId('fastest-HAM')).toBeVisible()
  await seek(page, 4200)
  await expect(timing.getByTestId('fastest-LEC')).toBeVisible()
  await expect(timing.getByTestId('fastest-HAM')).toHaveCount(0)
})

test('clicking a driver starts and stops follow', async ({ page }) => {
  await page.goto('/')
  await selectRace(page, /2024 · Bahrain Grand Prix/)
  await expect(page.getByText('Sakhir')).toBeVisible({ timeout: 30_000 })
  // Mid-race, so the cars are spread out and their labels do not overlap.
  await seek(page, 1800)

  const status = page.getByTestId('a11y-status')
  const follow = page.getByRole('button', { name: 'Follow selected driver' })
  const free = page.getByRole('button', { name: 'Free view' })
  const top = page.getByRole('button', { name: 'Top-down view' })
  const timing = page.getByRole('complementary', { name: 'Live timing' })
  const row = (code: string) => timing.getByRole('button', { name: new RegExp(code) }).first()

  await row('VER').click()
  await expect(status).toContainText('Driver VER selected')
  await expect(follow).toHaveAttribute('aria-pressed', 'true')

  await row('LEC').click()
  await expect(status).toContainText('Driver LEC selected')
  await expect(follow).toHaveAttribute('aria-pressed', 'true')

  await row('LEC').click()
  await expect(status).toContainText('No driver selected')
  await expect(free).toHaveAttribute('aria-pressed', 'true')

  // A driver marker does the same, and follow returns to the view it was entered from.
  await top.click()
  await page.locator('[data-driver-marker="VER"]').click()
  await expect(status).toContainText('Driver VER selected')
  await expect(follow).toHaveAttribute('aria-pressed', 'true')
  await page.locator('[data-driver-marker="VER"]').click()
  await expect(status).toContainText('No driver selected')
  await expect(top).toHaveAttribute('aria-pressed', 'true')
})

test('arrows and events change the selection only; Escape leaves follow', async ({ page }) => {
  await page.goto('/')
  await selectRace(page, /2024 · Bahrain Grand Prix/)
  await expect(page.getByText('Sakhir')).toBeVisible({ timeout: 30_000 })

  const status = page.getByTestId('a11y-status')
  const follow = page.getByRole('button', { name: 'Follow selected driver' })
  const free = page.getByRole('button', { name: 'Free view' })
  const viewport = page.getByRole('region', { name: /3D race track/ })
  const timing = page.getByRole('complementary', { name: 'Live timing' })
  const row = (code: string) => timing.getByRole('button', { name: new RegExp(code) }).first()
  const event = page.locator('button').filter({ hasText: / passed / }).first()
  const [, passer] = (await event.innerText()).match(/([A-Z]{3})\s+P\d+\s+passed/)!

  await viewport.focus()
  await page.keyboard.press('ArrowDown')
  await expect(status).toContainText('Driver VER selected')
  await expect(free).toHaveAttribute('aria-pressed', 'true')

  await row('VER').focus()
  await page.keyboard.press('ArrowDown')
  await expect(status).toContainText('Driver LEC selected')
  await expect(free).toHaveAttribute('aria-pressed', 'true')

  await event.click()
  await expect(status).toContainText(`Driver ${passer} selected`)
  await expect(free).toHaveAttribute('aria-pressed', 'true')

  // Clicking a driver who is selected but not followed starts follow.
  await row(passer).click()
  await expect(status).toContainText(`Driver ${passer} selected`)
  await expect(follow).toHaveAttribute('aria-pressed', 'true')

  // Already following: arrows and events move the followed driver and the camera stays in follow.
  await page.keyboard.press('ArrowDown')
  await expect(status).not.toContainText(`Driver ${passer} selected`)
  await expect(follow).toHaveAttribute('aria-pressed', 'true')
  await event.click()
  await expect(status).toContainText(`Driver ${passer} selected`)
  await expect(follow).toHaveAttribute('aria-pressed', 'true')
  await viewport.focus()
  await page.keyboard.press('ArrowDown')
  await expect(status).not.toContainText(`Driver ${passer} selected`)
  await expect(follow).toHaveAttribute('aria-pressed', 'true')

  await page.keyboard.press('Escape')
  await expect(status).toContainText('No driver selected')
  await expect(free).toHaveAttribute('aria-pressed', 'true')

  // Enter and the header button still work with no driver selected (the leader is followed).
  await page.keyboard.press('Enter')
  await expect(follow).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('Enter')
  await expect(free).toHaveAttribute('aria-pressed', 'true')
  await follow.click()
  await expect(follow).toHaveAttribute('aria-pressed', 'true')
  await free.click()
  await expect(free).toHaveAttribute('aria-pressed', 'true')
})

for (const [name, viewport] of [
  ['desktop', { width: 1440, height: 900 }],
  ['a phone', { width: 390, height: 844 }],
  ['the smallest phone', { width: 320, height: 568 }],
] as const) {
  test(`shows the lap chart and seeks to a lap on ${name}`, async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text())
    })
    await page.setViewportSize(viewport)
    await page.goto('/')
    await expect(page.locator('canvas')).toBeVisible({ timeout: 30_000 })
    await selectRace(page, /2024 · Bahrain Grand Prix/)
    await expect(page.getByText('Sakhir')).toBeVisible({ timeout: 30_000 })

    await page.getByRole('button', { name: 'Lap chart' }).click()
    const chart = page.getByRole('region', { name: 'Lap chart' })
    await expect(chart).toBeVisible()
    await expect(page.locator('canvas')).toBeHidden()

    // No lap is complete at the start, so nothing is given away.
    const drivers = chart.getByRole('button', { name: /after lap/ })
    await expect(drivers).toHaveCount(0)

    // Lap 10 starts as the leader completes lap 9; five seconds earlier it is still lap 9.
    await chart.getByRole('button', { name: 'Go to lap 10' }).click()
    const bar = page.getByTestId('playback-bar')
    await expect(bar).toContainText('10 / 57')
    await expect(chart.getByRole('button', { name: 'VER, P1 after lap 9' })).toBeVisible()
    await expect(chart.getByRole('button', { name: /after lap 10/ })).toHaveCount(0)
    await page.getByRole('button', { name: 'Step backward 5 seconds' }).click()
    await expect(bar).toContainText('9 / 57')

    // Clicking a line selects its driver; clicking it again, or Escape, clears it.
    const status = page.getByTestId('a11y-status')
    await chart.locator('[data-lap-line="VER"]').dispatchEvent('click')
    await expect(status).toContainText('Driver VER selected')
    await expect(chart.getByRole('button', { name: /^VER/ })).toHaveAttribute('aria-pressed', 'true')
    await chart.locator('[data-lap-line="VER"]').dispatchEvent('click')
    await expect(status).toContainText('No driver selected')
    await chart.getByRole('button', { name: /^VER/ }).click()
    await expect(status).toContainText('Driver VER selected')
    await page.keyboard.press('Escape')
    await expect(status).toContainText('No driver selected')

    // At the flag the lines reach the right edge, and no driver code is cut off.
    await seek(page, 5506)
    await expect(chart.getByRole('button', { name: 'VER, P1 after lap 57' })).toBeVisible()
    await expect(drivers).toHaveCount(20)
    const area = (await chart.boundingBox())!
    for (const label of await drivers.all()) {
      const box = (await label.boundingBox())!
      expect(box.x + box.width).toBeLessThanOrEqual(area.x + area.width)
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      viewport.width,
    )
    await page.waitForTimeout(300)
    await page.screenshot({ path: `test-results/lap-chart-${viewport.width}.png` })

    await page.getByRole('button', { name: 'Simple' }).click()
    await expect(page.locator('canvas')).toBeVisible()
    await expect(chart).toHaveCount(0)
    expect(errors).toEqual([])
  })
}

for (const [button, chart] of [
  ['Lap chart', 'Lap chart'],
  ['Tyres', 'Tyre chart'],
]) {
  test(`clearing the followed driver in the ${chart.toLowerCase()} leaves follow`, async ({ page }) => {
    await page.goto('/')
    await selectRace(page, /2024 · Bahrain Grand Prix/)
    await expect(page.getByText('Sakhir')).toBeVisible({ timeout: 30_000 })
    await seek(page, 1800)
    const timing = page.getByRole('complementary', { name: 'Live timing' })
    await timing.getByRole('button', { name: /VER/ }).first().click()
    await expect(page.getByRole('button', { name: 'Follow selected driver' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )

    await page.getByRole('button', { name: button, exact: true }).click()
    await page.getByRole('region', { name: chart }).getByRole('button', { name: /^VER/ }).click()
    await expect(page.getByTestId('a11y-status')).toContainText('No driver selected')
    await expect(page.getByRole('button', { name: 'Free view' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  })
}

for (const [name, viewport] of [
  ['desktop', { width: 1440, height: 900 }],
  ['a phone', { width: 390, height: 844 }],
  ['the smallest phone', { width: 320, height: 568 }],
] as const) {
  test(`shows the tyre chart and seeks to a lap on ${name}`, async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text())
    })
    await page.setViewportSize(viewport)
    await page.goto('/')
    await expect(page.locator('canvas')).toBeVisible({ timeout: 30_000 })
    await selectRace(page, /2024 · Bahrain Grand Prix/)
    await expect(page.getByText('Sakhir')).toBeVisible({ timeout: 30_000 })

    await page.getByRole('button', { name: 'Tyres', exact: true }).click()
    const chart = page.getByRole('region', { name: 'Tyre chart' })
    await expect(chart).toBeVisible()
    await expect(page.locator('canvas')).toBeHidden()

    // Everyone is on the first lap of their first set, so nothing is given away.
    const rows = chart.getByRole('button', { name: /, P\d+/ })
    await expect(rows).toHaveCount(20)
    const ver = chart.getByRole('button', { name: /^VER/ })
    await expect(ver).toHaveAccessibleName('VER, P1: Soft, lap 1, 3 laps old when fitted')
    await expect(chart.locator('[data-tyre-bar]')).toHaveCount(20)

    // Lap 20 starts for the leader after his first stop, on lap 17.
    await chart.getByRole('button', { name: 'Go to lap 20' }).click()
    await expect(page.getByTestId('playback-bar')).toContainText('20 / 57')
    await expect(ver).toHaveAccessibleName(
      'VER, P1: Soft, laps 1–17, 3 laps old when fitted; Hard, laps 18–20',
    )

    // A click on a row or its bar selects the driver; a second click, or Escape, clears it.
    const status = page.getByTestId('a11y-status')
    const details = chart.getByTestId('tyre-details')
    await ver.click()
    await expect(status).toContainText('Driver VER selected')
    await expect(ver).toHaveAttribute('aria-pressed', 'true')
    await expect(details).toContainText('Soft · laps 1–17 · 3 laps old when fitted')
    await expect(details).toContainText('Hard · laps 18–20')
    await ver.click()
    await expect(status).toContainText('No driver selected')
    await expect(details).not.toContainText('laps 1–17')
    await ver.locator('[data-tyre-bar]').first().click()
    await expect(status).toContainText('Driver VER selected')
    await page.keyboard.press('Escape')
    await expect(status).toContainText('No driver selected')

    // Hovering a bar shows its details, with the age of a set that was not new.
    await seek(page, 5506)
    await expect(ver).toHaveAccessibleName(
      'VER, P1: Soft, laps 1–17, 3 laps old when fitted; Hard, laps 18–37; Soft, laps 38–57',
    )
    await page.mouse.move(0, 0)
    await ver.locator('[data-tyre-bar]').first().hover()
    await expect(page.locator('[data-slot="tooltip-content"]')).toHaveText(
      'Soft · laps 1–17 · 3 laps old when fitted',
    )
    // One press of Escape clears the driver, although it also closes the open details.
    await page.locator('#main').focus()
    await page.keyboard.press('ArrowDown')
    await expect(status).toContainText('Driver VER selected')
    await expect(page.locator('[data-slot="tooltip-content"]')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(status).toContainText('No driver selected')

    // The set in use is in view below the chart, even after many stops on a narrow screen.
    await chart.getByRole('button', { name: /^SAR/ }).click()
    await expect(details.getByText('Soft · laps 41–55')).toBeInViewport({ ratio: 0.95 })
    await page.keyboard.press('Escape')

    // The last row can be reached, is big enough to tap, and the lap numbers stay in view.
    const last = rows.last()
    await last.click()
    await expect(last).toHaveAttribute('aria-pressed', 'true')
    await expect(last).toBeInViewport({ ratio: 1 })
    await expect(chart.getByRole('button', { name: 'Go to lap 50' })).toBeInViewport({ ratio: 1 })
    expect((await last.boundingBox())!.height).toBeGreaterThanOrEqual(24)

    // Seeking back takes the later stints away again.
    await seek(page, 0)
    await expect(ver).toHaveAccessibleName('VER, P1: Soft, lap 1, 3 laps old when fitted')
    await expect(chart.locator('[data-tyre-bar]')).toHaveCount(20)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      viewport.width,
    )
    await seek(page, 4000)
    await page.waitForTimeout(300)
    await page.screenshot({ path: `test-results/tyre-chart-${viewport.width}.png` })

    await page.getByRole('button', { name: 'Simple' }).click()
    await expect(page.locator('canvas')).toBeVisible()
    await expect(chart).toHaveCount(0)
    expect(errors).toEqual([])
  })
}

test('the splash over the track fades by itself', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('splash')).toBeVisible()
  await expect(page.getByTestId('splash')).toHaveCount(0)
})

test('dragging or scrolling the track dismisses the splash', async ({ page }) => {
  for (const act of [() => page.mouse.down(), () => page.mouse.wheel(0, 100)]) {
    await page.goto('/')
    const splash = page.getByTestId('splash')
    // Holds the splash, so only the viewer's own input can remove it.
    await splash.evaluate((element) => (element.style.animationPlayState = 'paused'))
    const box = (await splash.boundingBox())!
    await page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.75)
    await expect(splash).toBeVisible()
    await act()
    await expect(splash).toHaveCount(0)
    await page.mouse.up()
  }
})

for (const [name, viewport, panel, length] of [
  ['the smallest phone', { width: 320, height: 568 }, false, false],
  ['a big phone with a panel open', { width: 430, height: 932 }, true, false],
  ['a low window', { width: 1280, height: 600 }, false, true],
] as const) {
  test(`the telemetry does not cover the local time on ${name}`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await page.goto('/?race=yas-marina-circuit-2025&t=3600')
    await page.getByRole('button', { name: 'Follow selected driver' }).click()
    if (panel) await page.getByRole('button', { name: 'Expand live timing' }).click()
    await expect(page.getByTestId('local-time')).toHaveText('18:03 local time')
    const card = page.getByTestId('track-card')
    const telemetry = page.getByTestId('car-telemetry')
    await expect
      .poll(async () => {
        const above = (await card.boundingBox())!
        return (await telemetry.boundingBox())!.y - above.y - above.height
      })
      .toBeGreaterThanOrEqual(0)
    // The other lines only make room where there is none.
    await expect(card.getByText(/× elevation/)).toBeVisible({ visible: length })
  })
}

for (const [name, viewport] of [
  ['the smallest phone', { width: 320, height: 568 }],
  ['a computer', { width: 1440, height: 900 }],
] as const) {
  test(`the weather follows the playback time beside the track card on ${name}`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await page.goto('/?race=silverstone-2025')
    const weather = page.getByTestId('weather')
    await expect(weather).toHaveText(/Air 18°C\s*Track 26°C\s*Wind 5 km\/h from E$/)
    await seek(page, 1500)
    await expect(weather).toHaveText(/Air 18°C\s*Track 21°C\s*Wind 16 km\/h from NE$/)

    // Also beside the longest name of a circuit, and over the telemetry of the follow view.
    await page.goto('/?race=yas-marina-circuit-2025')
    await expect(weather).toHaveText(/Air 27°C/)
    await page.getByRole('button', { name: 'Follow selected driver' }).click()
    const box = (await weather.boundingBox())!
    expect(box.x + box.width).toBeLessThanOrEqual(viewport.width)
    for (const other of ['track-card', 'compass', 'car-telemetry']) {
      const { x, y, width, height } = (await page.getByTestId(other).boundingBox())!
      const apart = x + width <= box.x || y + height <= box.y || y >= box.y + box.height
      expect(apart, `the weather covers ${other}`).toBe(true)
    }
    await page.screenshot({ path: `test-results/weather-${viewport.width}.png` })
  })
}

test.describe('scenery', () => {
  // As on a first visit, where nothing is saved yet.
  test.use({ storageState: { cookies: [], origins: [] } })

  test('the track style can be switched, is remembered, and is only offered with scenery', async ({ page }) => {
    let downloads = 0
    page.on('request', (request) => {
      if (request.url().endsWith('/scenery/monza.json')) downloads += 1
    })
    await page.goto('/?race=monza-2025')
    const scenic = page.getByRole('button', { name: 'Scenic' })
    const simple = page.getByRole('button', { name: 'Simple' })
    const credit = page.getByRole('link', { name: '© OpenStreetMap contributors' })
    await expect(scenic).toHaveAttribute('aria-pressed', 'true')
    await expect(credit).toBeVisible()

    await simple.click()
    await expect(simple).toHaveAttribute('aria-pressed', 'true')
    await expect(credit).toBeHidden()
    // The scenery is kept while hidden: loading it again made the switch back stutter.
    await scenic.click()
    await expect(credit).toBeVisible()
    expect(downloads).toBe(1)
    await simple.click()
    await expect(credit).toBeHidden()
    await page.reload()
    await expect(simple).toHaveAttribute('aria-pressed', 'true')
    await scenic.click()
    await expect(credit).toBeVisible()

    // Without its scenery file, a circuit falls back to the bare track.
    await page.route('**/scenery/monza.json', (route) => route.fulfill({ status: 404 }))
    await page.reload()
    await expect(scenic).toBeDisabled()
    await expect(simple).toHaveAttribute('aria-pressed', 'true')
  })

  test('the loading screen stays until the scenery is there', async ({ page }) => {
    let release = () => {}
    const held = new Promise<void>((resolve) => (release = resolve))
    await page.route('**/scenery/suzuka.json', async (route) => {
      await held
      await route.continue()
    })
    await page.goto('/?race=monza-2025')
    const loading = page.getByTestId('loading')
    const credit = page.getByRole('link', { name: '© OpenStreetMap contributors' })
    await expect(credit).toBeVisible()
    await expect(loading).toHaveCount(0)

    const race = page.waitForResponse('**/data/suzuka-2025.json')
    await pickRace(page, /2025 · Japanese Grand Prix/)
    await (await race).finished()
    await expect(loading).toContainText('Japanese Grand Prix')
    await page.waitForTimeout(500)
    await expect(loading).toBeVisible()
    await expect(page.getByText('Suzuka')).toHaveCount(0)

    release()
    await expect(page.getByText('Suzuka')).toBeVisible()
    await expect(credit).toBeVisible()
    await expect(loading).toHaveCount(0)
  })

  for (const [name, viewport] of [
    ['desktop', { width: 1440, height: 900 }],
    ['the smallest phone', { width: 320, height: 568 }],
  ] as const) {
    test.describe(`for a viewer in another time zone, on ${name}`, () => {
      test.use({ timezoneId: 'America/New_York', viewport })

      test('the track card shows the local time at the circuit', async ({ page }) => {
        await page.goto('/?race=yas-marina-circuit-2025')
        const time = page.getByTestId('local-time')
        const card = page.getByTestId('track-card')
        const credit = page.getByRole('link', { name: '© OpenStreetMap contributors' })
        await expect(page.getByTestId('loading')).toHaveCount(0, { timeout: 30_000 })
        await expect(credit).toBeVisible()
        await expect(time).toHaveText('17:03 local time')
        await expect(card).toHaveText(/Yas Marina Circuit · 2025\s*17:03 local time\s*[\d.]+ km/)

        // It jumps with a seek, both ways, and stays in every camera view.
        await seek(page, 3600)
        await expect(time).toHaveText('18:03 local time')
        for (const view of ['Follow selected driver', 'Top-down view', 'Free view']) {
          await page.getByRole('button', { name: view }).click()
          await expect(time).toBeVisible()
        }
        await expect(page.getByTestId('splash')).toHaveCount(0)
        await page.screenshot({ path: `test-results/local-time-scenic-${viewport.width}.png` })

        await page.getByRole('button', { name: 'Simple' }).click()
        await expect(credit).toBeHidden()
        await expect(time).toHaveText('18:03 local time')
        await seek(page, 0)
        await expect(time).toHaveText('17:03 local time')
        await page.screenshot({ path: `test-results/local-time-simple-${viewport.width}.png` })

        // On one line, inside the card, and the card is inside the screen.
        const line = (await time.boundingBox())!
        const around = (await card.boundingBox())!
        expect(line.height).toBeLessThan(20)
        expect(await time.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0)
        expect(line.x).toBeGreaterThanOrEqual(around.x)
        expect(line.x + line.width).toBeLessThanOrEqual(around.x + around.width)
        expect(around.x + around.width).toBeLessThanOrEqual(viewport.width)

        // The card belongs to the track view, so a chart covers it.
        await page.getByRole('button', { name: 'Lap chart' }).click()
        await expect(time).toBeHidden()
      })
    })
  }

  test('a pit stop plays in the scenic style without errors', async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text())
    })
    await page.goto('/?race=monza-2025&driver=LAW&t=785')
    await expect(page.getByRole('link', { name: '© OpenStreetMap contributors' })).toBeVisible()
    await page.getByRole('button', { name: 'Follow selected driver' }).click()
    await expect(page.getByTestId('car-telemetry')).toBeVisible()
    await page.getByRole('button', { name: 'Play replay' }).click()
    await expect(page.getByTestId('car-speed')).toHaveText('0')
    await page.screenshot({ path: 'test-results/scenic-pit-stop.png' })
    await page.getByRole('button', { name: 'Top-down view' }).click()
    await expect(page.getByTestId('car-telemetry')).toHaveCount(0)
    expect(errors).toEqual([])
  })

  test('the light follows the sun in the scenic style, and never changes in the simple one', async ({ page }) => {
    // Loads three races, and draws two of them with their scenery.
    test.slow()
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text())
    })
    /** The mean brightness of the sky and of the land in front of the circuit, from 0 to 255. */
    const brightness = async () => {
      const image = (await page.screenshot()).toString('base64')
      return page.evaluate(async (source) => {
        const picture = new Image()
        picture.src = `data:image/png;base64,${source}`
        await picture.decode()
        const canvas = document.createElement('canvas')
        canvas.width = picture.width
        canvas.height = picture.height
        const context = canvas.getContext('2d')!
        context.drawImage(picture, 0, 0)
        const mean = (y: number) => {
          const { data } = context.getImageData(640, y, 100, 20)
          return data.reduce((sum, value, index) => (index % 4 === 3 ? sum : sum + value), 0) / (data.length * 0.75)
        }
        return { sky: mean(120), land: mean(660) }
      }, image)
    }
    const credit = page.getByRole('link', { name: '© OpenStreetMap contributors' })
    /** Opens a race and waits until nothing covers it. */
    const open = async (query: string) => {
      await page.goto(`/?race=${query}`)
      await expect(page.getByTestId('splash')).toBeVisible()
      await expect(page.getByTestId('splash')).toHaveCount(0)
      await expect(page.getByTestId('loading')).toHaveCount(0)
    }

    await open('silverstone-2025&t=1000')
    await expect(credit).toBeVisible()
    const day = await brightness()
    expect(day.sky).toBeGreaterThan(110)
    expect(day.land).toBeGreaterThan(50)
    await page.getByRole('button', { name: 'Simple' }).click()
    await expect(credit).toBeHidden()
    const simpleDay = await brightness()

    await open('las-vegas-2025&t=1000')
    const simpleNight = await brightness()
    expect(Math.abs(simpleNight.sky - simpleDay.sky)).toBeLessThan(1)
    expect(Math.abs(simpleNight.land - simpleDay.land)).toBeLessThan(1)
    await page.getByRole('button', { name: 'Scenic' }).click()
    await expect(credit).toBeVisible()
    await expect.poll(async () => (await brightness()).sky).toBeLessThan(60)

    // Abu Dhabi starts before sunset and ends in the dark; seeking back brings the light back.
    await open('yas-marina-circuit-2025&t=1')
    await expect(credit).toBeVisible()
    await expect.poll(async () => (await brightness()).sky).toBeGreaterThan(90)
    await seek(page, 5000)
    await expect.poll(async () => (await brightness()).sky).toBeLessThan(60)
    await seek(page, 1)
    await expect.poll(async () => (await brightness()).sky).toBeGreaterThan(90)
    expect(errors).toEqual([])
  })

  test('the scenic style shows the rain of the race, and holds it still in a pause', async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text())
    })
    // The shower at Silverstone starts after 20 minutes and is gone 45 minutes later.
    await page.goto('/?race=silverstone-2025&t=1')
    await expect(page.getByTestId('splash')).toBeVisible()
    await expect(page.getByTestId('splash')).toHaveCount(0)
    await expect(page.getByTestId('loading')).toHaveCount(0)
    /** How much more blue than red the sky is. */
    const blue = async () => {
      const [red, , sky] = await meanColor(page, [640, 120, 100, 20])
      return sky - red
    }
    await expect.poll(blue).toBeGreaterThan(40)
    await seek(page, 1500)
    await expect.poll(blue).toBeLessThan(25)
    // A piece of the land without anything but rain in front of it.
    const land = { clip: { x: 760, y: 620, width: 160, height: 160 } }
    const paused = await page.screenshot(land)
    await page.waitForTimeout(500)
    expect((await page.screenshot(land)).equals(paused)).toBe(true)
    await page.getByRole('button', { name: 'Play replay' }).click()
    await expect.poll(async () => (await page.screenshot(land)).equals(paused)).toBe(false)
    await page.getByRole('button', { name: 'Follow selected driver' }).click()
    await expect(page.getByTestId('car-telemetry')).toBeVisible()
    await page.screenshot({ path: 'test-results/scenic-rain.png' })
    await seek(page, 5000)
    await page.getByRole('button', { name: 'Free view' }).click()
    await expect.poll(blue).toBeGreaterThan(40)
    expect(errors).toEqual([])
  })

  test('a barrier fades where it hides the road, and only there', async ({ page }) => {
    // Into turn 3 of Singapore, where the inside wall stands in front of the road after the turn.
    await page.goto('/?race=singapore-2025&t=1860')
    await expect(page.getByTestId('loading')).toHaveCount(0, { timeout: 30_000 })
    await page.getByRole('button', { name: 'Follow selected driver' }).click()
    /** How bright the picture is at each place, from 0 to 255. */
    const brightness = async (places: { x: number; y: number }[]) => {
      const image = (await page.screenshot()).toString('base64')
      return page.evaluate(
        async ([source, at]) => {
          const picture = new Image()
          picture.src = `data:image/png;base64,${source}`
          await picture.decode()
          const canvas = document.createElement('canvas')
          canvas.width = picture.width
          canvas.height = picture.height
          const context = canvas.getContext('2d')!
          context.drawImage(picture, 0, 0)
          return at.map(({ x, y }) => context.getImageData(x, y, 1, 1).data[0])
        },
        [image, places] as const,
      )
    }
    // Open road, the top of the inside wall with the road behind it, its foot, and the wall across the road.
    const places = [{ x: 400, y: 440 }, { x: 400, y: 470 }, { x: 400, y: 488 }, { x: 400, y: 410 }]
    await expect
      .poll(async () => {
        const [open, road, foot, across] = await brightness(places)
        // Under the floodlighting the road is lighter than the walls.
        return { road: open - road < 12, foot: open - foot > 15, across: open - across > 15 }
      })
      .toEqual({ road: true, foot: true, across: true })
  })
})
