import { useState } from "react";

import { ConnectDialog } from "@/components/fine-tuning/connect-dialog";
import { SettingsCard } from "@/components/fine-tuning/settings-card";
import { TraceCaptureSettings } from "@/components/fine-tuning/trace-capture-settings";
import { Button } from "@/components/ui/button";
import { useProductContext } from "@/hooks/use-product-context";
import { ReadOnlyNotice, SettingsHeader } from "./settings-layout";

export const WorkspacePrivacySettingsPage = () => {
  const { workspaceId, workspaces, selectedOrganization } = useProductContext();
  const workspace = workspaces.find((row) => row.id === workspaceId);
  const [connectOpen, setConnectOpen] = useState(false);

  return (
    <>
      <SettingsHeader
        title="Privacy"
        description="Control how request content is captured and how long it is kept."
        actions={
          /* How to send traffic to capture: beside the capture policy it
             feeds, rather than on Models. */
          <Button variant="outline" onClick={() => setConnectOpen(true)}>
            Capture traffic
          </Button>
        }
      />
      <ReadOnlyNotice organization={selectedOrganization} />
      {workspace ? (
        <SettingsCard>
          <TraceCaptureSettings />
        </SettingsCard>
      ) : (
        <p role="status">Loading workspace privacy settings…</p>
      )}
      <ConnectDialog open={connectOpen} onOpenChange={setConnectOpen} />
    </>
  );
};
