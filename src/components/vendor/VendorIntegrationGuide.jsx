"use client";

import { useState } from "react";
import { Alert, Button, Modal } from "react-bootstrap";
import apiRoutes from "@/constants/apis";
import vendorService from "@/services/vendorService";

export default function VendorIntegrationGuide({ vendorCode }) {
  const [guide, setGuide] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [downloading, setDownloading] = useState(false);

  const generate = async () => {
    setBusy(true);
    setError("");
    try {
      setGuide(await vendorService.generateIntegrationGuide(vendorCode));
    } catch (failure) {
      setError(failure.message || "Unable to generate the integration guide.");
    } finally {
      setBusy(false);
    }
  };

  const base = apiRoutes.vendors.externalApiBase;
  const sku = guide?.StockMandatory ? "<mapped-vendor-sku>" : "PARCEL";
  const example = JSON.stringify({
    VendorCode: vendorCode,
    orderNO: "YOUR-WAYBILL-NUMBER",
    ShipmentSize: "SMALL",
    CustomerName: "Example Receiver",
    CustomerPhone: "0700000000",
    ReceiverCity: "Nairobi",
    ReceiverStreet: "Example Street",
    OrderAmount: 0,
    PaidAmount: 0,
    SaleDetailArray: [{ SKUProductCode: sku, ProductName: "Parcel", ProductQuantity: 1, ProductPrice: 0, TotalAmount: 0 }],
  }, null, 2);
  const docs = guide && [
    `# Cossim API integration for ${guide.VendorName}`,
    `Vendor code: ${guide.VendorCode}\nAPI key: ${guide.ApiKey}`,
    guide.StockMandatory ? "Use a mapped SKU from your Cossim product catalog." : "Parcel SKU: PARCEL",
    `## Create a shipment\nPOST ${base}/GenerateOrderTx\nX-API-Key: ${guide.ApiKey}\nContent-Type: application/json\n\n${example}`,
    "Use a unique waybill number in orderNO. Cossim prefixes it with your vendor code internally. Check Error and SaleID in the response.",
    `## Track a shipment\nGET ${base}/GetShipmentTrackingHistory?VendorCode=${vendorCode}&OrderNO=YOUR-WAYBILL-NUMBER\nPass X-API-Key. Data contains OrderNO, CurrentStatus, and PreviousStatusArray.`,
    `## Accept a return\nPOST ${base}/AcceptReturn\nPass X-API-Key and send VendorCode, the full Cossim OrderNO, and optional Notes. The return must be awaiting vendor acceptance (403).`,
    `## Payment operations\nPOST ${base}/UpdateOrderPayment\nPass X-API-Key and send vendorCode, orderNO, PaidAmount, and TransactionID. Check Error and Message in the response.\n\nPOST ${base}/PostMpesaOrder\nPass X-API-Key and send vendorCode, orderNumber, and phoneNumber. Confirm M-Pesa setup with Cossim before use.`,
    guide.CallbackUrl
      ? `## Status callback\nPOST ${guide.CallbackUrl}\nThe callback JSON contains orderNo, vendorCode, statusId, statusName, notes, and eventTime. Test delivery and payload handling before going live.`
      : "## Status callback\nNo status callback URL is configured.",
  ].join("\n\n");

  const download = async () => {
    setError("");
    setDownloading(true);
    try {
      const { createVendorIntegrationPdf } = await import("@/utils/vendorIntegrationPdf");
      const filenameCode = guide.VendorCode.replace(/[^a-zA-Z0-9_-]/g, "_");
      const appendix = [
        "## API v1 specification",
        "This appendix describes the planned v1 contract. Use the routes in the vendor guide above for the current integration.",
        guide.Documentation,
      ].join("\n\n");
      createVendorIntegrationPdf(docs, appendix).save(`Cossim-API-Guide-${filenameCode}.pdf`);
    } catch {
      setError("Unable to download the PDF. Try again.");
    } finally {
      setDownloading(false);
    }
  };

  return (
    <>
      <Button variant="outline-primary" onClick={generate} disabled={busy}>
        {busy ? "Generating…" : "Generate API Guide"}
      </Button>
      {error && !guide && <Alert variant="danger" className="mb-0">{error}</Alert>}
      <Modal show={!!guide} onHide={() => { setGuide(null); setError(""); }} size="lg" scrollable>
        <Modal.Header closeButton><Modal.Title>Vendor API Guide</Modal.Title></Modal.Header>
        <Modal.Body>
          <p>The PDF includes the vendor setup and full API reference. It contains the vendor’s active API key.</p>
          {error && <Alert variant="danger">{error}</Alert>}
          <pre className="bg-light p-3 rounded text-wrap">{docs}</pre>
        </Modal.Body>
        <Modal.Footer>
          <Button onClick={download} disabled={downloading}>
            {downloading ? "Preparing PDF…" : "Download PDF"}
          </Button>
        </Modal.Footer>
      </Modal>
    </>
  );
}
