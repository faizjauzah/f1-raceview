import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

const viewport = (page: Page) => page.getByRole('region', { name: /3D race track/ })
const marker = (page: Page, turn: string) => page.locator(`[data-corner-marker="${turn}"]`)
const button = (page: Page, name: string) => page.getByRole('button', { name })

const middle = async (page: Page, turn: string) => {
  const box = (await marker(page, turn).boundingBox())!
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

/** The place of a turn's marker once the camera has come to rest. */
async function settled(page: Page, turn: string) {
  // A marker behind the camera is hidden, until the camera has moved on far enough.
  await expect(marker(page, turn)).toBeVisible()
  let last = await middle(page, turn)
  let still = 0
  // More than one look without movement, because a slow machine can take that long for a frame.
  await expect
    .poll(async () => {
      const now = await middle(page, turn)
      still = Math.hypot(now.x - last.x, now.y - last.y) < 0.3 ? still + 1 : 0
      last = now
      return still
    }, { intervals: [200] })
    .toBeGreaterThanOrEqual(3)
  return last
}

/** How far apart two turns are on the screen, which grows with the zoom. */
async function spread(page: Page, from = '1') {
  const [a, b] = [await settled(page, from), await settled(page, '10')]
  return Math.hypot(a.x - b.x, a.y - b.y)
}

const centre = async (page: Page) => {
  const box = (await viewport(page).boundingBox())!
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

const distance = (a: { x: number; y: number }, b: { x: number; y: number }) =>
  Math.hypot(a.x - b.x, a.y - b.y)

/** How far the compass is turned clockwise, in degrees from -180 to 180. */
const heading = (page: Page) =>
  page.getByTestId('compass').locator('svg').evaluate((dial) => {
    const { a, b } = new DOMMatrix(getComputedStyle(dial).transform)
    return (Math.atan2(b, a) * 180) / Math.PI
  })

/** Waits until the compass, and so the view, is turned well away from north. */
const turnedAway = (page: Page) =>
  expect.poll(async () => Math.abs(await heading(page))).toBeGreaterThan(30)

async function rightDrag(page: Page, x: number, y: number) {
  const hand = await centre(page)
  await page.mouse.move(hand.x, hand.y)
  await page.mouse.down({ button: 'right' })
  await page.mouse.move(hand.x + x, hand.y + y, { steps: 8 })
  await page.mouse.up({ button: 'right' })
}

async function open(page: Page) {
  await page.goto('/?race=austin-2025')
  await expect(page.getByTestId('loading')).toHaveCount(0, { timeout: 30_000 })
  await expect(marker(page, '1')).toBeAttached()
}

test('a drag moves the track with the hand, and a right-drag turns it', async ({ page }) => {
  await open(page)
  await button(page, 'Top-down view').click()
  const start = await settled(page, '1')
  const other = await settled(page, '10')
  const hand = await centre(page)

  await page.mouse.move(hand.x, hand.y)
  await page.mouse.down()
  await page.mouse.move(hand.x + 90, hand.y + 60, { steps: 8 })
  await page.mouse.up()
  const moved = await settled(page, '1')
  // The hills are nearer to the camera, so they move a little further.
  expect(Math.abs(moved.x - start.x - 90)).toBeLessThan(15)
  expect(Math.abs(moved.y - start.y - 60)).toBeLessThan(15)

  // Seen from straight above, turning keeps every distance.
  const turned = (await settled(page, '10')).x - moved.x
  await page.mouse.move(hand.x, hand.y)
  await page.mouse.down({ button: 'right' })
  await page.mouse.move(hand.x + 150, hand.y + 100, { steps: 8 })
  await page.mouse.up({ button: 'right' })
  const [a, b] = [await settled(page, '1'), await settled(page, '10')]
  expect(Math.abs(b.x - a.x - turned)).toBeGreaterThan(20)
  expect(Math.abs(distance(a, b) - distance(start, other))).toBeLessThan(25)
})

test('scrolling zooms in on the turn under the cursor', async ({ page }) => {
  await open(page)
  const before = await spread(page, '11')
  const at = await settled(page, '11')
  await page.mouse.move(at.x, at.y)
  for (let step = 0; step < 8; step += 1) await page.mouse.wheel(0, -100)
  // The label floats above its turn, so it rises a little as the turn comes closer.
  expect(distance(await settled(page, '11'), at)).toBeLessThan(60)
  expect(await spread(page, '11')).toBeGreaterThan(before * 2)
})

test('a turn can be clicked, and the active camera button shows the whole circuit', async ({
  page,
}) => {
  await open(page)
  const start = await settled(page, '1')
  const before = await spread(page, '11')
  await marker(page, '11').click()
  expect(distance(await settled(page, '11'), await centre(page))).toBeLessThan(60)
  expect(await spread(page, '11')).toBeGreaterThan(before * 2)
  await expect(page.getByTestId('turn-status')).toHaveText('Turn 11 in view.')

  await button(page, 'Free view').click()
  expect(distance(await settled(page, '1'), start)).toBeLessThan(2)
  await expect(page.getByTestId('turn-status')).toHaveText('')
})

test('a drag that starts and ends on a turn does not go to it', async ({ page }) => {
  await open(page)
  const at = await settled(page, '12')
  await page.mouse.move(at.x, at.y)
  await page.mouse.down()
  await page.mouse.move(at.x + 40, at.y, { steps: 5 })
  await settled(page, '12')
  await page.mouse.up()
  await expect(page.getByTestId('turn-status')).toHaveText('')
  expect(distance(await settled(page, '12'), at)).toBeLessThan(80)
})

test('T, plus, minus and Home move the camera', async ({ page }) => {
  await open(page)
  const status = page.getByTestId('turn-status')
  const start = await settled(page, '1')
  const wide = await spread(page)
  await viewport(page).focus()
  await page.keyboard.press('t')
  await expect(status).toHaveText('Turn 1 in view.')
  await page.keyboard.press('t')
  await expect(status).toHaveText('Turn 2 in view.')
  await page.keyboard.press('Shift+T')
  await page.keyboard.press('Shift+T')
  await expect(status).toHaveText('Turn 20 in view.')

  await page.keyboard.press('Home')
  expect(distance(await settled(page, '1'), start)).toBeLessThan(2)
  await page.keyboard.press('+')
  await page.keyboard.press('+')
  const close = await spread(page)
  expect(close).toBeGreaterThan(wide * 1.2)
  await page.keyboard.press('-')
  expect(await spread(page)).toBeLessThan(close)
})

test('the compass turns with the view, and a click or N turns it north in place', async ({ page }) => {
  await open(page)
  const compass = page.getByTestId('compass')
  const status = page.getByTestId('turn-status')
  expect(await heading(page)).toBeCloseTo(0, 0)

  for (const name of ['Free view', 'Top-down view']) {
    await button(page, name).click()
    await settled(page, '1')
    await marker(page, '11').click()
    const place = await settled(page, '11')
    const before = await spread(page, '11')

    await rightDrag(page, 150, 0)
    await turnedAway(page)
    await compass.click()
    await expect.poll(async () => Math.abs(await heading(page))).toBeLessThan(0.5)
    expect(distance(await settled(page, '11'), place)).toBeLessThan(5)
    expect(Math.abs((await spread(page, '11')) - before)).toBeLessThan(5)
  }

  await rightDrag(page, -150, 0)
  await turnedAway(page)
  await viewport(page).focus()
  await page.keyboard.press('n')
  await expect.poll(async () => Math.abs(await heading(page))).toBeLessThan(0.5)

  // At a turn, facing north does not lose the place in the lap.
  await marker(page, '11').click()
  await expect(status).toHaveText('Turn 11 in view.')
  await compass.click()
  await expect(status).toHaveText('Turn 11 in view.')
})

test('in the follow view the compass shows the direction and cannot be clicked', async ({ page }) => {
  await open(page)
  await expect(page.getByTestId('compass')).toBeEnabled()
  await viewport(page).focus()
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('compass')).toBeDisabled()
  // The grid at Austin does not face north, so the chase camera turns the dial.
  await expect.poll(async () => Math.abs(await heading(page))).toBeGreaterThan(20)
  await page.waitForTimeout(1500)
  const before = await heading(page)
  await page.keyboard.press('n')
  await page.waitForTimeout(800)
  expect(Math.abs((await heading(page)) - before)).toBeLessThan(2)
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('compass')).toBeEnabled()
})

test('leaving the follow view returns to the same place; a new race starts wide', async ({
  page,
}) => {
  await open(page)
  const start = await settled(page, '1')
  await marker(page, '11').click()
  const place = await settled(page, '11')

  await viewport(page).focus()
  await page.keyboard.press('Enter')
  await expect(button(page, 'Follow selected driver')).toHaveAttribute('aria-pressed', 'true')
  await expect(marker(page, '11')).toHaveCSS('pointer-events', 'none')
  await page.waitForTimeout(800)
  await page.keyboard.press('Enter')
  await expect(button(page, 'Free view')).toHaveAttribute('aria-pressed', 'true')
  expect(distance(await settled(page, '11'), place)).toBeLessThan(3)

  for (const name of [/2025 · Monaco Grand Prix/, /2025 · United States Grand Prix/]) {
    await page.getByRole('combobox', { name: 'Select race' }).click()
    await page.getByRole('option', { name }).click()
    await expect(page.getByTestId('loading')).toHaveCount(0, { timeout: 30_000 })
  }
  expect(distance(await settled(page, '1'), start)).toBeLessThan(3)
})

test('an event moves the camera only when its place is out of view', async ({ page }) => {
  await open(page)
  const start = await settled(page, '1')
  const banner = page.getByText(/^LAP \d+ · Turn \d+$/)
  const event = page.locator('button').filter({ hasText: / passed / }).filter({ hasText: /Turn 12\b/ })
  await event.first().click()
  await expect(banner).toBeVisible()
  expect(distance(await settled(page, '1'), start)).toBeLessThan(2)

  await viewport(page).focus()
  await page.keyboard.press('Home')
  await page.keyboard.press('Shift+T')
  await settled(page, '20')
  await event.nth(1).click()
  await settled(page, '12')
  const box = (await banner.boundingBox())!
  const middleOfBanner = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  expect(distance(middleOfBanner, await centre(page))).toBeLessThan(200)
})

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  test('the compass fits between the track card and the weather', async ({ page }) => {
    await open(page)
    const box = async (id: string) => (await page.getByTestId(id).boundingBox())!
    const [card, compass, weather] = [await box('track-card'), await box('compass'), await box('weather')]
    expect(compass.x).toBeGreaterThanOrEqual(card.x + card.width)
    expect(compass.x + compass.width).toBeLessThanOrEqual(weather.x)
    expect(compass.width).toBeGreaterThanOrEqual(40)
  })

  test('one finger moves, a pinch zooms, and a tap goes to a turn', async ({ page }) => {
    await open(page)
    await button(page, 'Top-down view').click()
    const start = await settled(page, '1')
    const before = await spread(page)
    const { x, y } = await centre(page)
    const client = await page.context().newCDPSession(page)
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', points: number[][]) =>
      client.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: points.map(([px, py], id) => ({ x: px, y: py, id })),
      })

    await touch('touchStart', [[x, y]])
    for (let step = 1; step <= 6; step += 1) await touch('touchMove', [[x + step * 5, y + step * 5]])
    await touch('touchEnd', [])
    const moved = await settled(page, '1')
    expect(Math.abs(moved.x - start.x - 30)).toBeLessThan(10)
    expect(Math.abs(moved.y - start.y - 30)).toBeLessThan(10)

    await touch('touchStart', [[x - 20, y], [x + 20, y]])
    for (let step = 1; step <= 8; step += 1) {
      await touch('touchMove', [[x - 20 - step * 6, y], [x + 20 + step * 6, y]])
    }
    await touch('touchEnd', [])
    expect(await spread(page)).toBeGreaterThan(before * 2)

    await button(page, 'Top-down view').click()
    const turn = await settled(page, '15')
    await page.touchscreen.tap(turn.x, turn.y)
    await expect(page.getByTestId('turn-status')).toHaveText(/Turn \d+ in view/)
  })
})
