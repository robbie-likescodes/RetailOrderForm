# Lake Otis • Private Google test setup

Create a separate spreadsheet and a new Apps Script project bound to it. Leave the existing Retail Order Form Database, its scripts, triggers and deployments alone. A Google Drive connection in ChatGPT does not authorize a Cloud terminal to edit Apps Script.

## 1. Prepare the test spreadsheet

1. Use the supplied **Retail Order Form - TEST.xlsx**. To rebuild it from the catalog snapshot, run `python3 tools/build_test_workbook.py` with openpyxl installed. It writes to the folder above the repository.
2. In a private folder in [Google Drive](https://drive.google.com/), choose **New → File upload**. Open the uploaded workbook with Google Sheets and choose **File → Save as Google Sheets**. If Drive already converted it, use the native spreadsheet.
3. In the Google version, keep the name **Retail Order Form - TEST** exactly. Check **Share → General access → Restricted**. The first tab should say **RETAIL_ORDER_TEST_V1** in A1. Expect nine tabs, 427 test products, 30 categories and 311 columns on Orders. Order and contact tabs should only have headers. Product SKUs are synthetic. QuickBooks mappings are empty.
4. In this new spreadsheet, choose **Extensions → Apps Script**. Name the project **Retail Order Form - TEST**. An empty project should have only the initial Code.gs and a hidden manifest. If you see existing business code, close it and verify that you are in the new spreadsheet.

## 2. Choose a way to install the source

### Option A • Give this Cloud workspace direct access

The [Google Apps Script API setting](https://script.google.com/home/usersettings) and a separate OAuth sign-in are required for direct source editing. Use a dedicated test Google account that can edit only this new workbook. Google's script management permission can cover all projects that account can access. Anyone with editor access to a bound workbook may also edit its script. Keep the access list small.

1. In **Project Settings** in the new script editor, copy **Script ID**. Use the project ID labeled Script ID, distinct from the spreadsheet ID or a deployment ID.
2. In the same test account, open the API setting above and turn **Google Apps Script API** on. An administrator can restrict this on managed accounts.
3. Open a private terminal on the **same Codex Cloud computer as this chat**. If using SSH, use the current environment's SSH instructions. A login on another computer stays on that computer.
4. In this workspace, run the commands below. The helper uses Node 20+ and downloads Google clasp 3.4.1 with npx. Enter the new Script ID when prompted.

```sh
cd /workspace/RetailOrderForm
node tools/google-test.mjs login
```

5. Open the Google link printed in the terminal, confirm the test account, and review access to Apps Script projects and your account email. This login uses a separate CLI scope list. It does not request deployment, Drive, Gmail or Sheets access. If the browser redirects to localhost and cannot connect, copy the **full resulting address** from your address bar and paste it **only at the waiting terminal prompt**. Never share that address, login codes, password, tokens or credentials files in chat.
6. The helper attempts a read-only source backup. When you see **Read succeeded**, tell the assistant that the test connection is ready. It can now compare the backup and install the reviewed modules in the new project. The helper itself never uploads, runs or deploys code. If only the backup failed after sign-in, verify the API setting and Script ID and run `node tools/google-test.mjs backup`.

The helper keeps credentials, the selected project ID and backups under `~/.config/retail-order-test/` outside Git. Use `node tools/google-test.mjs logout` to remove the local login. Review or revoke the Google grant under [Google Account connections](https://myaccount.google.com/connections). A replacement Cloud computer may need a fresh sign-in.

### Option B • Install in your own Google editor

No terminal, cloud login or Apps Script API setting is needed for this option. It leaves script editing in your hands.

1. In the **new test project** rename the initial Code.gs to **Setup** and replace the sample function with the contents of `apps-script/Setup.gs`.
2. Use the **+** next to Files → **Script** for each remaining module. Use the base name without .gs. Copy each matching file from `apps-script/` into its own editor tab. The eight names are **Access, Catalog, Delivery, Orders, QuickBooks, Reports, Sheets, Web**.
3. Under **Project Settings**, enable **Show “appsscript.json” manifest file in editor**. In Editor open **appsscript.json** and replace its contents with the supplied manifest. Save. Only the nine .gs files and this manifest belong in this test project.

## 3. Verify inside Google

1. Once the modules have been installed, select **Setup.gs**. In the function list choose **setupLakeOtisTest**, then **Run**. Review the permissions for the test account. Google Sheets access is broad because Apps Script must open the selected workbook by ID. The project also reads the active account email for access checks. No mail access is needed.
2. Check the execution log for **TEST ready | 427 products | 30 categories | 311 order columns**. Setup checks the marked workbook, stores its ID and the signed-in tester in Script Properties, and sets Anchorage time. Repeating it with the same test owner preserves orders.
3. Choose **checkLakeOtisCatalog** and run it. Expect **TEST catalog OK | 427 active products | 30 active categories | 406 White Peach**. This reads through the project handlers without saving orders. Leave **Deploy** untouched.

## Access limits and next milestone

The first setup account can use all test actions. No staff access is added automatically. In Project Settings → Script Properties, optional comma-separated **TEST_BARISTA_EMAILS**, **TEST_DRIVER_EMAILS** and **TEST_MANAGER_EMAILS** control action permissions. Baristas read the catalog and submit Lake Otis orders. Drivers list orders and save pick statuses. Managers read the catalog, test health and history. Anonymous and unlisted users are rejected. A missing active Google identity also blocks the request. These checks do not grant Google file access or authenticate the existing static website.

Keep stores off this test project. Phase 2 will connect the new role interfaces through an authenticated client, persist changes and deliveries and run a three-device rehearsal. The local pilot already tests the white peach scenario. The Google project still needs that integration.
