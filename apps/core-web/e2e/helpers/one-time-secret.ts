import { expect, type Locator, type Page, type TestInfo } from "@playwright/test";
import { DE_SETTINGS } from "./de-settings";

const O = DE_SETTINGS.oneTimeSecret;

/**
 * AUT-2198: Escape on a one-time secret dialog asks first. "Zurück" keeps the dialog and its value,
 * a second Escape plus "Ohne Speichern schließen" closes it. Attaches the prompt as evidence.
 */
export async function expectEscapeAsksBeforeClosing(page: Page, secretDialog: Locator, testInfo: TestInfo, attachmentName: string) {
  await expect(secretDialog.getByText(O.onlyOnce)).toBeVisible();
  await page.keyboard.press("Escape");
  const prompt = page.getByRole("alertdialog", { name: O.confirm.title });
  await expect(prompt).toBeVisible();
  await expect(secretDialog).toBeVisible();
  await testInfo.attach(attachmentName, { body: await page.screenshot(), contentType: "image/png" });
  await prompt.getByRole("button", { name: O.confirm.back }).click();
  await expect(prompt).toBeHidden();
  await expect(secretDialog).toBeVisible();
}
