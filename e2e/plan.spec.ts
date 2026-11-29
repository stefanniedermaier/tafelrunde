// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, test, type ConsoleMessage, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'

function collectProblems(page: Page): string[] {
  const problems: string[] = []
  page.on('console', (msg: ConsoleMessage) => {
    if (msg.type() === 'error') problems.push(msg.text())
  })
  page.on('pageerror', (err) => problems.push(err.message))
  return problems
}

async function setup(page: Page) {
  await page.goto('/')
  await page.getByLabel('Dein Name').fill('Anna')
  await page.getByRole('button', { name: 'Los geht’s' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Einkaufslisten')
}

/** Katalogrezept öffnen und für heute einplanen. */
async function planCatalogRecipe(page: Page, title: string) {
  await page
    .getByRole('navigation', { name: 'Hauptmenü' })
    .getByRole('link', { name: 'Rezepte' })
    .click()
  await page.getByLabel('Quelle').selectOption({ label: 'Katalog' })
  await page.getByRole('link', { name: title }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(title)
  await page.getByRole('button', { name: 'Einplanen' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Einplanen' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Wochenplan')
}

test('Planen → Einkaufen → Kochen', async ({ page }) => {
  const problems = collectProblems(page)
  await setup(page)

  // Grundvorräte: Salz ist immer im Haus
  await page.getByRole('link', { name: 'Mitglieder & Einladen' }).click()
  await page.getByRole('button', { name: '+ Salz' }).click()
  await expect(page.getByRole('button', { name: 'Salz entfernen' })).toBeVisible()

  await planCatalogRecipe(page, 'Zwetschgendatschi')
  await planCatalogRecipe(page, 'Spaghetti mit Tomatensauce')
  const today = page.locator('.day--today')
  await expect(today.locator('.entry__title')).toHaveText([
    /Zwetschgendatschi/,
    /Spaghetti mit Tomatensauce/,
  ])

  // Vorschau: Unterrezept-Frage, Grundvorrat abgewählt, Herkunft sichtbar
  await page.getByRole('button', { name: 'Woche auf die Einkaufsliste' }).click()
  const preview = page.getByRole('dialog', { name: /Auf die Einkaufsliste/ })
  await expect(preview.getByText('„Hefeteig“ schon vorhanden?')).toBeVisible()
  await expect(preview.getByRole('checkbox', { name: /Salz/ })).not.toBeChecked()
  await expect(preview.getByText('immer im Haus')).toBeVisible()
  await expect(preview.getByRole('checkbox', { name: /Weizenmehl|Mehl/ })).toBeChecked()
  await expect(preview.getByRole('textbox', { name: 'Menge für Zwetschgen' })).toHaveValue('1,5 kg')
  await expect(preview.getByRole('checkbox', { name: /Zucker/ })).toBeVisible()
  await expect(preview.getByText('für: Zwetschgendatschi').first()).toBeVisible()
  // Hefeteig ist schon da: Mehl fällt weg
  await preview.getByRole('radio', { name: 'Ja – weglassen' }).check()
  await expect(preview.getByRole('checkbox', { name: /Mehl/ })).toHaveCount(0)
  await preview.getByRole('button', { name: /übernehmen$/ }).click()

  // Liste: Kategorien und Herkunft
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Einkaufsliste')
  await expect(page.getByRole('heading', { level: 2, name: 'Obst & Gemüse' })).toBeVisible()
  await expect(page.getByRole('checkbox', { name: /^Zwetschgen\b/ })).toBeVisible()
  await expect(page.getByText('für: Spaghetti mit Tomatensauce').first()).toBeVisible()
  await expect(page.getByRole('checkbox', { name: /^Spaghetti\b/ })).toBeVisible()
  await expect(page.getByRole('checkbox', { name: /^Salz/ })).toHaveCount(0)

  // Spaghetti aus dem Plan nehmen: offene Einträge passen sich nach Rückfrage an
  await page
    .getByRole('navigation', { name: 'Hauptmenü' })
    .getByRole('link', { name: 'Plan' })
    .click()
  await page.getByRole('button', { name: /Entfernen\s*:\s*Spaghetti mit Tomatensauce/ }).click()
  const ask = page.getByRole('dialog', { name: 'Einkaufsliste anpassen?' })
  await expect(ask).toContainText('Spaghetti')
  await ask.getByRole('button', { name: 'Liste anpassen' }).click()
  await page
    .getByRole('navigation', { name: 'Hauptmenü' })
    .getByRole('link', { name: 'Einkauf' })
    .click()
  await page.getByRole('link', { name: 'Einkaufsliste' }).click()
  await expect(page.getByRole('checkbox', { name: /^Zwetschgen\b/ })).toBeVisible()
  await expect(page.getByRole('checkbox', { name: /^Spaghetti\b/ })).toHaveCount(0)

  // Heute kochen: von der Startseite direkt in den Kochmodus
  await page.getByRole('link', { name: '← Alle Listen' }).click()
  await expect(page.getByText('Heute kochen')).toBeVisible()
  await page.locator('.today').getByRole('link', { name: 'Zwetschgendatschi' }).click()
  await expect(page.getByRole('dialog', { name: 'Zwetschgendatschi' })).toContainText(
    'Schritt 1 von',
  )
  await page.getByRole('dialog').getByRole('button', { name: 'Schließen' }).click()

  // Gekocht markieren
  await page
    .getByRole('navigation', { name: 'Hauptmenü' })
    .getByRole('link', { name: 'Plan' })
    .click()
  await page.getByRole('button', { name: /^Gekocht\s*:\s*Zwetschgendatschi/ }).click()
  await expect(page.getByRole('dialog', { name: 'Guten Appetit!' })).toBeVisible()
  await page.getByRole('button', { name: 'Fertig' }).click()
  await expect(page.locator('.day--today').getByText('gekocht', { exact: true })).toBeVisible()

  expect(problems).toEqual([])
})

test('Ideen-Pool, Verschieben per Dialog und Drag & Drop, Mahlzeiten', async ({ page }) => {
  await setup(page)
  await page
    .getByRole('navigation', { name: 'Hauptmenü' })
    .getByRole('link', { name: 'Plan' })
    .click()
  await page.getByRole('button', { name: 'Idee hinzufügen' }).click()
  await page.getByLabel('Rezept oder Gericht').fill('Lasagne')
  await page.getByRole('dialog').getByRole('button', { name: 'Einplanen' }).click()
  await expect(page.locator('.pool .entry__title')).toHaveText(['Lasagne'])

  // Per Dialog auf heute verschieben
  await page.getByRole('button', { name: /Einplanen\s*:\s*Lasagne/ }).click()
  const date = await page.evaluate(() => {
    const d = new Date()
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  })
  await page.getByRole('dialog').getByLabel('Tag', { exact: true }).fill(date)
  await page.getByRole('dialog').getByRole('button', { name: 'Übernehmen' }).click()
  await expect(page.locator('.day--today .entry__title')).toHaveText(['Lasagne'])
  await expect(page.locator('.pool .entry')).toHaveCount(0)

  // Per Drag & Drop zurück in den Ideen-Pool
  await page.locator('.day--today .entry__title').dragTo(page.locator('.pool h2'))
  await expect(page.locator('.pool .entry__title')).toHaveText(['Lasagne'])

  // Mahlzeiten anpassen
  await page.getByText('Mahlzeiten anpassen').click()
  await page.getByLabel('Mahlzeiten').fill('Mittagessen, Abendessen')
  await page.getByRole('button', { name: 'Speichern' }).click()
  await expect(page.locator('.day--today h3')).toHaveText(['Mittagessen', 'Abendessen'])
})

for (const theme of ['light', 'dark'] as const) {
  test(`Barrierefreiheit Wochenplan (${theme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme })
    await setup(page)
    await planCatalogRecipe(page, 'Spaghetti mit Tomatensauce')
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze()
    expect(
      results.violations.flatMap((v) => v.nodes.map((n) => `${v.id} ${n.target.join(' ')}`)),
    ).toEqual([])
    await page.getByRole('button', { name: 'Woche auf die Einkaufsliste' }).click()
    const dialog = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze()
    expect(
      dialog.violations.flatMap((v) => v.nodes.map((n) => `${v.id} ${n.target.join(' ')}`)),
    ).toEqual([])
  })
}
