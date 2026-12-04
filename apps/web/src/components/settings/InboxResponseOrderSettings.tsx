/* oxlint-disable t3code/no-untranslated-copy -- fork-only copy stays English: the fork does not add to upstream translation catalogs. */
import { DEFAULT_UNIFIED_SETTINGS } from "@t3tools/contracts/settings";

import { Switch } from "../ui/switch";
import { SettingResetButton, SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";

export function InboxResponseOrderRow() {
  const setting = useSearchableSetting();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  return (
    <SettingsRow
      {...setting("inbox-response-order")}
      description="Keep inbox threads ordered by when the agent last finished or you last sent, instead of the order you drag them into. Always on with the Working section."
      resetAction={
        settings.sidebarInboxResponseOrderEnabled !==
        DEFAULT_UNIFIED_SETTINGS.sidebarInboxResponseOrderEnabled ? (
          <SettingResetButton
            ariaLabel="Reset order by last response to default"
            onClick={() =>
              updateSettings({
                sidebarInboxResponseOrderEnabled:
                  DEFAULT_UNIFIED_SETTINGS.sidebarInboxResponseOrderEnabled,
              })
            }
          />
        ) : null
      }
      control={
        <Switch
          checked={settings.sidebarWorkingShelfEnabled || settings.sidebarInboxResponseOrderEnabled}
          disabled={settings.sidebarWorkingShelfEnabled}
          onCheckedChange={(checked) =>
            updateSettings({ sidebarInboxResponseOrderEnabled: Boolean(checked) })
          }
          aria-label="Order by last response"
        />
      }
    />
  );
}
