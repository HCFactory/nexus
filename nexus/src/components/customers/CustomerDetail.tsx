"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Pencil, Trash2 } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { deleteCustomerAction, type CustomerEditContext } from "@/app/actions/customerEditing";
import { retryCustomerPush, type BillcomCustomerView } from "@/app/actions/billcomCustomers";
import { formatDate, formatMoney } from "@/lib/format";
import {
  BusinessCentralCustomer,
  BusinessCentralCustomerLedgerEntry,
  BusinessCentralSalesInvoice,
} from "@/types/database";
import { CustomerForm, customerFormValues } from "./CustomerForm";
import { DELETE_CONFIRM } from "./CustomersClient";
import { ShipToSection } from "./ShipToSection";
import type { ShipToOptions } from "./ShipToDialog";
import type { ShipToRow } from "@/types/salesOrders";
import { CardOnFileCard } from "./CardOnFileCard";
import type { CustomerCardView } from "@/types/stripe";
import { BillcomStatusBadge, billcomSaveNote } from "./billcomStatus";

interface CustomerDetailProps {
  customer: BusinessCentralCustomer;
  invoices: BusinessCentralSalesInvoice[];
  ledgerEntries: BusinessCentralCustomerLedgerEntry[];
  edit?: CustomerEditContext;
  /** Bill.com link status for this customer; omitted or off = hidden. */
  billcom?: BillcomCustomerView;
  /** Saved ship-to addresses (empty/omitted hides nothing; the section still shows). */
  shipTos?: ShipToRow[];
  shipToOptions?: ShipToOptions;
  /** Card on file + setup link state; omitted hides the card. */
  cardView?: CustomerCardView;
  /** A note to show on arrival, e.g. after the customer was just created. */
  initialNotice?: string;
}

const NO_SHIP_TO_OPTIONS: ShipToOptions = { taxAreas: [], locations: [], shipmentMethods: [] };

function ReadonlyField({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="min-w-0 space-y-1">
      <p className="text-[11px] uppercase tracking-wide text-foreground-subtle">
        {label}
      </p>
      <div className="text-sm text-foreground">{value}</div>
    </div>
  );
}

function FieldCard({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-xl border border-border bg-surface-raised p-4 card-shadow">
      <h3 className="mb-3 text-sm font-semibold text-foreground">{title}</h3>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {children}
      </div>
    </div>
  );
}

export function CustomerDetail({ customer, invoices, ledgerEntries, edit, billcom, shipTos = [], shipToOptions = NO_SHIP_TO_OPTIONS, cardView, initialNotice }: CustomerDetailProps) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const [notice, setNotice] = useState<string | null>(initialNotice ?? null);
  const [isRetrying, startRetry] = useTransition();
  const number = customer.bc_customer_number ?? "";
  const link = billcom?.on && number ? billcom.links[number] : undefined;

  const retry = () => {
    setError(null);
    setNotice(null);
    startRetry(async () => {
      const res = await retryCustomerPush(number);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setNotice(billcomSaveNote(res.billcom) ?? "Sent to Bill.com.");
      router.refresh();
    });
  };
  const canEdit = edit?.canEdit === true;

  const remove = () => {
    if (!window.confirm(DELETE_CONFIRM)) return;
    setError(null);
    startTransition(async () => {
      const res = await deleteCustomerAction(customer.id);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      const note = billcomSaveNote(res.billcom);
      if (note) window.alert(`Deleted. ${note}`);
      router.push("/customers");
    });
  };

  const address = [customer.address_line_1, customer.address_line_2]
    .filter(Boolean)
    .join(", ");
  const cityLine = [customer.city, customer.state, customer.postal_code]
    .filter(Boolean)
    .join(", ");

  return (
    <div className="flex h-[calc(100vh-3.5rem)] min-h-0 flex-col overflow-hidden">
      <header className="flex flex-wrap items-center gap-3 border-b border-border px-5 py-4">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight text-foreground">
              {customer.display_name}
            </h1>
            {customer.blocked && customer.blocked !== "" && (
              <Badge variant="destructive">Blocked: {customer.blocked}</Badge>
            )}
          </div>
          <p className="mt-1 font-mono text-xs text-foreground-muted">
            {customer.bc_customer_number ?? "No BC number"}
          </p>
        </div>
        {canEdit && (
          <div className="flex gap-2">
            <Button
              type="button"
              size="icon-sm"
              variant="outline"
              aria-label="Edit customer"
              title="Edit customer"
              disabled={isPending}
              onClick={() => setEditing(true)}
            >
              <Pencil className="size-4" />
            </Button>
            <Button
              type="button"
              size="icon-sm"
              variant="outline"
              aria-label="Delete customer"
              title="Delete customer"
              disabled={isPending}
              onClick={remove}
            >
              <Trash2 className="size-4" />
            </Button>
          </div>
        )}
      </header>

      {error && (
        <div role="alert" className="border-b border-border bg-destructive-subtle px-5 py-2 text-sm text-destructive">
          {error}
        </div>
      )}

      {notice && (
        <div className="border-b border-border bg-warning-subtle px-5 py-2 text-sm text-foreground">{notice}</div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        <div className="mx-auto max-w-5xl space-y-4">
          {canEdit && edit && editing && (
            <CustomerForm
              customer={{ id: customer.id, values: customerFormValues(customer) }}
              templates={edit.templates}
              selectOptions={edit.selectOptions}
              onCancel={() => setEditing(false)}
              onDone={({ billcom: saved }) => {
                setEditing(false);
                setNotice(billcomSaveNote(saved));
                router.refresh();
              }}
            />
          )}
          <FieldCard title="Profile and contact">
            <ReadonlyField label="Name" value={customer.display_name} />
            <ReadonlyField label="Email" value={customer.email ?? "—"} />
            <ReadonlyField label="Phone" value={customer.phone_number ?? "—"} />
            <ReadonlyField label="Website" value={customer.website ?? "—"} />
          </FieldCard>

          <FieldCard title="Billing address">
            <ReadonlyField label="Address" value={address || "—"} />
            <ReadonlyField label="City / State / Postal" value={cityLine || "—"} />
            <ReadonlyField label="Country" value={customer.country ?? "—"} />
          </FieldCard>

          {number && (
            <ShipToSection
              customerNumber={number}
              defaultCode={customer.ship_to_code ?? ""}
              rows={shipTos}
              canEdit={canEdit}
              options={shipToOptions}
            />
          )}

          {cardView && number && (
            <CardOnFileCard customerNumber={number} customerEmail={customer.email} view={cardView} />
          )}

          {billcom?.on && (
            <div className="rounded-xl border border-border bg-surface-raised p-4 card-shadow">
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-semibold text-foreground">Bill.com</h3>
                {link ? <BillcomStatusBadge status={link.status} /> : <Badge variant="secondary">Not sent yet</Badge>}
                {billcom.canRetry && number && (
                  <Button type="button" size="sm" variant="outline" disabled={isRetrying} onClick={retry}>
                    {isRetrying ? "Sending…" : "Retry"}
                  </Button>
                )}
              </div>
              {link?.lastError && <p className="text-sm text-destructive">{link.lastError}</p>}
              <p className="mt-1 text-xs text-foreground-subtle">
                Bill.com has no CC email field, so the CC address isn&apos;t sent.
              </p>
            </div>
          )}

          <FieldCard title="Commercial terms">
            <ReadonlyField label="Currency" value={customer.currency_code ?? "—"} />
            <ReadonlyField
              label="Payment terms"
              value={customer.payment_terms_code || "—"}
            />
            <ReadonlyField
              label="Blocked"
              value={
                customer.blocked && customer.blocked !== "" ? (
                  <Badge variant="destructive">{customer.blocked}</Badge>
                ) : (
                  <Badge variant="success">No</Badge>
                )
              }
            />
            <ReadonlyField
              label="Balance"
              value={formatMoney(customer.balance, customer.currency_code)}
            />
          </FieldCard>

          <div className="rounded-xl border border-border bg-surface-raised card-shadow">
            <div className="border-b border-border px-4 py-3">
              <h3 className="text-sm font-semibold text-foreground">Sales invoices</h3>
            </div>
            {invoices.length === 0 ? (
              <p className="px-4 py-6 text-center text-sm text-foreground-muted">
                No invoices synced for this customer.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-border text-sm">
                  <thead className="text-left text-xs uppercase tracking-wide text-foreground-subtle">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">Number</th>
                      <th className="px-4 py-2.5 font-medium">Posting date</th>
                      <th className="px-4 py-2.5 font-medium">Due date</th>
                      <th className="px-4 py-2.5 text-right font-medium">Total (incl. tax)</th>
                      <th className="px-4 py-2.5 font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {invoices.map((invoice) => (
                      <tr key={invoice.id}>
                        <td className="px-4 py-2.5 font-mono text-xs text-foreground-muted">
                          {invoice.bc_invoice_number ?? "—"}
                        </td>
                        <td className="px-4 py-2.5 text-foreground-muted">
                          {formatDate(invoice.posting_date)}
                        </td>
                        <td className="px-4 py-2.5 text-foreground-muted">
                          {formatDate(invoice.due_date)}
                        </td>
                        <td className="px-4 py-2.5 text-right text-foreground">
                          {formatMoney(
                            invoice.total_amount_including_tax,
                            invoice.currency_code
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-foreground-muted">
                          {invoice.status ?? "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="rounded-xl border border-border bg-surface-raised card-shadow">
            <div className="border-b border-border px-4 py-3">
              <h3 className="text-sm font-semibold text-foreground">Ledger entries</h3>
            </div>
            {ledgerEntries.length === 0 ? (
              <p className="px-4 py-6 text-center text-sm text-foreground-muted">
                No ledger entries synced for this customer.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-border text-sm">
                  <thead className="text-left text-xs uppercase tracking-wide text-foreground-subtle">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">Posting date</th>
                      <th className="px-4 py-2.5 font-medium">Document type</th>
                      <th className="px-4 py-2.5 font-medium">Document number</th>
                      <th className="px-4 py-2.5 text-right font-medium">Amount</th>
                      <th className="px-4 py-2.5 text-right font-medium">Remaining</th>
                      <th className="px-4 py-2.5 font-medium">Open</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {ledgerEntries.map((entry) => (
                      <tr key={entry.id}>
                        <td className="px-4 py-2.5 text-foreground-muted">
                          {formatDate(entry.posting_date)}
                        </td>
                        <td className="px-4 py-2.5 text-foreground-muted">
                          {entry.document_type ?? "—"}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-xs text-foreground-muted">
                          {entry.document_no ?? "—"}
                        </td>
                        <td className="px-4 py-2.5 text-right text-foreground">
                          {formatMoney(entry.amount, entry.currency_code)}
                        </td>
                        <td className="px-4 py-2.5 text-right text-foreground">
                          {formatMoney(entry.remaining_amount, entry.currency_code)}
                        </td>
                        <td className="px-4 py-2.5">
                          <Badge variant={entry.open ? "warning" : "secondary"}>
                            {entry.open ? "Open" : "Closed"}
                          </Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
