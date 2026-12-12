import { expect, type Locator, type Page } from "@playwright/test";
import { DE_SETTINGS } from "./de-settings";

const O = DE_SETTINGS.oneTimeSecret;

/** AUT-2198: Escape on a one-time secret dialog asks first. Returns the open prompt for the caller's screenshot. */
export async function pressEscapeExpectPrompt(page: Page, secretDialog: Locator) {
  await expect(secretDialog.getByText(O.onlyOnce)).toBeVisible();
  await page.keyboard.press("Escape");
  const prompt = page.getByRole("alertdialog", { name: O.confirm.title });
  await expect(prompt).toBeVisible();
  return prompt;
}

/** A click on the overlay outside the dialog asks as well. */
export async function clickOutsideExpectPrompt(page: Page, secretDialog: Locator) {
  await expect(secretDialog).toBeVisible();
  await page.mouse.click(2, 2);
  const prompt = page.getByRole("alertdialog", { name: O.confirm.title });
  await expect(prompt).toBeVisible();
  return prompt;
}

/** "Zurück" keeps the secret dialog and its value. */
export async function goBackFromPrompt(prompt: Locator, secretDialog: Locator) {
  await prompt.getByRole("button", { name: O.confirm.back }).click();
  await expect(prompt).toBeHidden();
  await expect(secretDialog).toBeVisible();
}
