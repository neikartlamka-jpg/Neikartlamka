"use client";

/** Client demos for the component gallery (development only). Nothing here calls a real write. */
import { useState } from "react";
import { Button } from "@toumun/ui-web";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { useTableSelection } from "@/components/data-table-client";
import { FieldHint } from "@/components/field-hint";
import { SaveBar } from "@/components/save-bar";
import { toast } from "@/components/toast";
import { undoToast } from "@/components/undo-toast";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function ConfirmDemo() {
  return (
    <div className="flex flex-wrap gap-2">
      <ConfirmDialog
        trigger={{ label: "Approve product" }}
        title="Approve “Black rice 1 kg”?"
        body="It goes live on the store straight away."
        confirmLabel="Approve"
        done="Product approved"
        refresh={false}
        onConfirm={() => wait(500)}
      />
      <ConfirmDialog
        trigger={{ label: "Hide banner" }}
        title="Hide the Christmas banner?"
        body="It stops showing on the home page. You can show it again from Archived."
        confirmLabel="Hide banner"
        done="Banner hidden"
        refresh={false}
        onConfirm={() => wait(400)}
        undo={() => wait(300)}
      />
      <ConfirmDialog
        trigger={{ label: "Suspend seller", variant: "danger" }}
        title="Suspend Lamka Fresh Mart?"
        body="The shop disappears from the store and can't take orders until you reactivate it."
        confirmLabel="Suspend seller"
        destructive
        typed="Lamka Fresh Mart"
        reason="required"
        reasonHint="The shop owner sees this reason."
        done="Seller suspended"
        refresh={false}
        onConfirm={() => wait(600)}
      />
    </div>
  );
}

export function UndoDemo() {
  return (
    <div className="flex flex-wrap gap-2">
      <Button
        variant="secondary"
        onClick={() => undoToast("Coupon XMAS25 archived", () => wait(300))}
      >
        Archive coupon (with Undo)
      </Button>
      <Button variant="secondary" onClick={() => toast("Settings saved")}>
        Plain toast
      </Button>
      <Button variant="secondary" onClick={() => toast("We couldn't reach the server.", "error")}>
        Error toast
      </Button>
    </div>
  );
}

export function SaveBarDemo() {
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState(0);
  return (
    <form
      id="demo-form"
      className="max-w-md grid gap-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setSaving(true);
        await wait(600);
        setSaving(false);
        setSavedAt(Date.now());
        toast("Changes saved");
      }}
    >
      <div>
        <label htmlFor="demo-fee" className="text-body-sm font-medium">
          Delivery charge in town (₹)
        </label>
        <input
          id="demo-fee"
          name="fee"
          type="number"
          inputMode="numeric"
          defaultValue={30}
          aria-describedby="demo-fee-hint"
          className="mt-1.5 h-11 w-full rounded-sm border border-control bg-surface px-3 text-body"
        />
        <FieldHint id="demo-fee-hint">From ₹0 to ₹200. Applies to new orders only.</FieldHint>
      </div>
      <p className="text-caption text-ink-3">
        Change the number: the save bar appears at the bottom.
      </p>
      <SaveBar form="demo-form" saving={saving} savedKey={savedAt} />
    </form>
  );
}

export function DemoBulkActions() {
  const { ids, clear } = useTableSelection();
  return (
    <>
      <Button
        size="sm"
        variant="secondary"
        className="border-white/30 bg-transparent text-white hover:bg-white/10 hover:text-white"
        onClick={() => {
          toast(`${ids.length} marked as packed`);
          clear();
        }}
      >
        Mark packed
      </Button>
      <Button
        size="sm"
        className="bg-white text-ink hover:bg-white/90"
        onClick={() => {
          toast(`${ids.length} assigned to a rider`);
          clear();
        }}
      >
        Assign rider
      </Button>
    </>
  );
}
