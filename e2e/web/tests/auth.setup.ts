import { test as setup } from "@playwright/test";
import { AUTH, CUSTOMER_PHONE, SELLER, SELLER_PHONE, SHOP, signIn } from "./helpers";

setup("sign in the demo customer", async ({ page }) => {
  await signIn(page, `${SHOP}/account`, CUSTOMER_PHONE);
  await page.context().storageState({ path: AUTH.customer });
});

setup("sign in the demo shop owner", async ({ page }) => {
  await signIn(page, `${SELLER}/signin`, SELLER_PHONE);
  await page.context().storageState({ path: AUTH.seller });
});
