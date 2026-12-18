/** A Scribe's profile photo on their admin profile (POR11), with Remove for managers who may edit them. */
import { Trash2 } from "lucide-react";
import { ScribeAvatar } from "@/components/scribe-avatar";
import { useConfirm } from "@/components/confirm";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { adminError, usePortalAdminActions } from "./api";

export function ScribePhotoRow({ id, name, photoUrl, canEdit }: { id: string; name: string; photoUrl: string; canEdit: boolean }) {
  const toast = useToast();
  const confirm = useConfirm();
  const { removePhoto } = usePortalAdminActions();
  return (
    <div className="flex items-center gap-stack">
      <ScribeAvatar name={name} photoUrl={photoUrl} size="lg" />
      {canEdit && (
        <Button
          size="sm"
          variant="ghost"
          loading={removePhoto.isPending}
          onClick={async () => {
            if (!(await confirm({ title: `Remove ${name}'s photo?`, description: "They can add a new one under Me in the portal.", confirmLabel: "Remove photo" }))) return;
            removePhoto.mutate(id, { onSuccess: () => toast("Photo removed."), onError: (e) => toast(adminError(e)) });
          }}
        >
          <Trash2 /> Remove photo
        </Button>
      )}
    </div>
  );
}
