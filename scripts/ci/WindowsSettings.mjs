import { withWindowsEditor } from './WindowsElectron.mjs'

await withWindowsEditor(async (launch) => {
  await launch(1, async (page) => {
    await page.getByRole('button', { name: 'Set up later', exact: true }).click()
    await page.locator('button[aria-label="Settings"]').click()
    await page.locator('dialog select').selectOption('zh-CN')
    await page.locator('dialog button[aria-label="关闭"]').click()
    await page.getByRole('button', { name: '导出', exact: true }).waitFor()
    console.log('Launch 1: visible export button “导出”')
  })
  await launch(2, async (page) => {
    await page.getByRole('button', { name: '导出', exact: true }).waitFor()
    console.log('Launch 2: visible export button “导出”')
  })
})
