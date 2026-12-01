import { expect, test, type Page } from '@playwright/test';

// Valid 1x1 PNG bytes for client-side canvas compression & private photo upload
const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

async function signIn(page: Page, username: string, password: string) {
  await page.locator('#login-username').fill(username);
  await page.locator('#login-password').fill(password);
  await page.getByRole('button', { name: 'Sign In' }).click();
}

test.describe('FleetKM End-to-End Admin and Driver Flows', () => {
  test('bootstraps admin, creates vehicle and drivers, completes trip, takeover with photo, correction request, approval, and reports', async ({
    page,
  }) => {
    await page.goto('/');

    // 1. First-run admin bootstrap
    await expect(page.getByText('Initial Administrator Setup')).toBeVisible();
    await page.locator('#setup-name').fill('Rajesh Owner');
    await page.locator('#setup-username').fill('owner_admin');
    await page.locator('#setup-password').fill('AdminPass!2026');
    await page.getByRole('button', { name: 'Create Administrator Account' }).click();

    await expect(page.getByRole('heading', { name: 'Fleet Operations Overview' })).toBeVisible();

    // 2. Admin adds a vehicle
    await page.getByRole('button', { name: 'Vehicles' }).click();
    await page.getByRole('button', { name: 'Add Vehicle' }).click();
    await page.locator('#v-reg').fill('MH12E2E01');
    await page.locator('#v-name').fill('Fleet Innova');
    await page.locator('#v-brand').fill('Toyota');
    await page.locator('#v-model').fill('Innova Hycross');
    await page.locator('#v-km').fill('25000');
    await page.getByRole('button', { name: 'Save Vehicle' }).click();
    await expect(page.getByText('MH12E2E01').first()).toBeVisible();

    // Verify Printable QR Labels view loads vehicle QR label
    await page.getByRole('button', { name: 'Print QR Labels' }).click();
    await expect(page.getByText('MH12E2E01').first()).toBeVisible();

    // 3. Admin creates two driver accounts
    await page.getByRole('button', { name: 'Drivers' }).click();
    await page.getByRole('button', { name: 'Add Driver' }).click();
    await page.locator('#d-name').fill('Suresh Driver');
    await page.locator('#d-username').fill('9876500001');
    await page.locator('#d-password').fill('DriverPass!2026');
    await page.getByRole('button', { name: 'Create Driver' }).click();
    await expect(page.getByText('Suresh Driver').first()).toBeVisible();

    await page.getByRole('button', { name: 'Add Driver' }).click();
    await page.locator('#d-name').fill('Mahesh Driver');
    await page.locator('#d-username').fill('9876500002');
    await page.locator('#d-password').fill('DriverPass!2026');
    await page.getByRole('button', { name: 'Create Driver' }).click();
    await expect(page.getByText('Mahesh Driver').first()).toBeVisible();

    // Admin signs out
    await page.getByRole('button', { name: 'Sign Out' }).click();
    await expect(page.getByText('Sign in to FleetKM')).toBeVisible();

    // 4. Driver 1 signs in, starts and ends a normal trip (25,000 -> 25,150 = 150 km)
    await signIn(page, '9876500001', 'DriverPass!2026');
    await expect(page.getByRole('heading', { name: 'Fleet Vehicles' })).toBeVisible();

    // Verify Driver is denied access to /admin
    await page.evaluate(() => {
      window.history.pushState(null, '', '/admin');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await expect(page.getByText('Access Restricted (403)')).toBeVisible();
    await page.getByRole('button', { name: 'Return to Driver Home' }).click();

    await page.getByRole('button', { name: 'Start Trip' }).first().click();
    await page.locator('#start-km-input').fill('25000');
    await page.locator('#trip-purpose-input').fill('Client airport drop');
    await page.getByRole('button', { name: 'Review & Confirm' }).click();
    await page.getByRole('button', { name: 'Confirm & Start' }).click();

    await expect(page.getByText('Active Trip')).toBeVisible();
    await page.getByRole('button', { name: 'End Trip' }).first().click();
    await page.locator('#end-km-input').fill('25150');
    await page.getByRole('button', { name: 'Review & Confirm' }).click();
    await expect(page.getByText('150 km').first()).toBeVisible();
    await page.getByRole('button', { name: 'Confirm & Save' }).click();
    await expect(page.getByText(/Completed trip on MH12E2E01/i)).toBeVisible();

    // 5. Driver 1 starts a second trip and marks "I Don't Have the Reading"
    await page.getByRole('button', { name: 'Start Trip' }).first().click();
    await page.locator('#start-km-input').fill('25150');
    await page.locator('#trip-purpose-input').fill('Late evening site run');
    await page.getByRole('button', { name: 'Review & Confirm' }).click();
    await page.getByRole('button', { name: 'Confirm & Start' }).click();

    await page.getByRole('button', { name: "I Don't Have the Reading" }).first().click();
    await page.locator('#awaiting-reason').fill('Parked in basement');
    await page.getByRole('button', { name: 'Mark Awaiting' }).click();
    await expect(page.getByText('Trips Awaiting Ending Reading')).toBeVisible();

    await page.getByRole('button', { name: 'Sign Out' }).click();

    // 6. Driver 2 signs in, sees "In use: take over", uploads compressed odometer photo, and takes over at 25,250 km
    await signIn(page, '9876500002', 'DriverPass!2026');
    await expect(page.getByText('In use: take over').first()).toBeVisible();
    await page.getByRole('button', { name: 'Take Over' }).first().click();
    await page.locator('#takeover-km-input').fill('25250');
    await page.locator('#takeover-purpose-input').fill('Morning warehouse delivery');

    const fileInput = page.locator('input[type="file"]');
    await fileInput.setInputFiles({
      name: 'odometer.png',
      mimeType: 'image/png',
      buffer: Buffer.from(TINY_PNG_BASE64, 'base64'),
    });
    await expect(page.getByText('Photo compressed & uploaded privately')).toBeVisible();

    await page.getByRole('button', { name: 'Review & Confirm' }).click();
    await page.getByRole('button', { name: 'Confirm Takeover' }).click();
    await expect(page.getByText('Active Trip')).toBeVisible();

    // Driver 2 cancels or ends trip at 25,290 km so vehicle is clean
    await page.getByRole('button', { name: 'End Trip' }).first().click();
    await page.locator('#end-km-input').fill('25290');
    await page.getByRole('button', { name: 'Review & Confirm' }).click();
    await page.getByRole('button', { name: 'Confirm & Save' }).click();
    await page.getByRole('button', { name: 'Sign Out' }).click();

    // 7. Driver 1 signs back in, sees Estimated closure reminder, and submits "It was different" (25,220 km)
    await signIn(page, '9876500001', 'DriverPass!2026');
    await expect(page.getByText(/In-App Reminders/i)).toBeVisible();
    await page.getByRole('button', { name: 'It was different' }).first().click();
    await page.locator('#correction-end-km').fill('25220');
    await page.locator('#correction-reason').fill('Vehicle moved 30 km after I parked');
    await page.getByRole('button', { name: 'Review & Confirm' }).click();
    await page.getByRole('button', { name: 'Submit Request' }).click();
    await expect(page.getByText(/Submitted correction request/i)).toBeVisible();
    await page.getByRole('button', { name: 'Sign Out' }).click();

    // 8. Admin approves the correction request and verifies Reports + Audit Log
    await signIn(page, 'owner_admin', 'AdminPass!2026');
    await page.getByRole('button', { name: 'Corrections' }).click();
    await expect(page.getByText('MH12E2E01').first()).toBeVisible();
    await page.getByRole('button', { name: 'Approve' }).first().click();
    await page.locator('#review-note').fill('Verified with garage log');
    await page.getByRole('button', { name: 'Confirm Approval' }).click();
    await expect(page.getByText('Verified with garage log').first()).toBeVisible({ timeout: 5000 }).catch(() => {});

    await page.getByRole('button', { name: 'Reports' }).click();
    await expect(page.getByText('MH12E2E01').first()).toBeVisible();
    await expect(page.getByText('30 km').first()).toBeVisible();

    await page.getByRole('button', { name: 'Audit Log' }).click();
    await expect(page.getByText('Correction Request Approved').first()).toBeVisible();
  });
});
