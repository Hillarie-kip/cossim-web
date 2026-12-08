import { api } from "@/lib/apiClient";
import apiRoutes from "@/constants/apis";

const buildAnalyticsUrl = (baseUrl, params = {}) => {
  const query = new URLSearchParams();

  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== "") {
      query.append(key, String(value));
    }
  });

  return `${baseUrl}${query.size ? `?${query.toString()}` : ""}`;
};

const unwrapAnalyticsResponse = (response, fallbackMessage) => {
  if (response?.Error === true || response?.error === true) {
    throw new Error(
      response?.Message ?? response?.message ??
      response?.ErrorMessage ?? response?.errorMessage ?? fallbackMessage
    );
  }

  const responseCode = response?.ResponseCode ?? response?.responseCode;
  const message =
    response?.ResponseMessage ?? response?.responseMessage ?? fallbackMessage;

  if (responseCode !== undefined && Number(responseCode) !== 1) {
    throw new Error(
      response?.ErrorMessage ?? response?.errorMessage ?? message
    );
  }

  return response?.ResponseData ?? response?.responseData ?? {};
};

export const getShipmentOrderAnalytics = async (params = {}) => {
  const url = buildAnalyticsUrl(apiRoutes.analytics.shipmentOrders, params);
  const response = await api.get(url);
  return unwrapAnalyticsResponse(
    response.data,
    "Failed to retrieve shipment order analytics."
  );
};

export const getShipmentTrackingAnalytics = async (params = {}) => {
  const url = buildAnalyticsUrl(apiRoutes.analytics.shipmentTracking, params);
  const response = await api.get(url);
  return unwrapAnalyticsResponse(
    response.data,
    "Failed to retrieve shipment tracking analytics."
  );
};

const analyticsService = {
  getDCARReport,
  getDeliveryRateReport,
  getDeliveryRateMonthly,
  getShipmentOrderAnalytics,
  getShipmentTrackingAnalytics,
};

export default analyticsService;

export async function getDCARReport(params = {}) {
  const response = await api.get(buildAnalyticsUrl(apiRoutes.analytics.dcAR, params));
  return unwrapAnalyticsResponse(response.data, "Failed to retrieve the DC AR report.");
}

/**
 * Delivery Rate report: one row per DC, DC staff member and rider, with
 * All/Delivered counts for today, this week and this month (dbo.spOpsDeliveryRate).
 * Accepts the rows either as ResponseData itself or as ResponseData.Rows.
 */
const toRowList = (data) => {
  if (Array.isArray(data)) return data;
  const rows = data?.Rows ?? data?.rows;
  return Array.isArray(rows) ? rows : [];
};

export async function getDeliveryRateReport(params = {}) {
  const response = await api.get(buildAnalyticsUrl(apiRoutes.analytics.deliveryRate, params));
  return toRowList(unwrapAnalyticsResponse(response.data, "Failed to retrieve the delivery rate report."));
}

/**
 * Delivery Rate monthly comparison (dbo.spOpsDeliveryRateMonthly): one row per
 * DC/rider per month with AllOrders and Delivered, plus staff-to-DC mapping rows.
 */
export async function getDeliveryRateMonthly(params = {}) {
  const response = await api.get(buildAnalyticsUrl(apiRoutes.analytics.deliveryRateMonthly, params));
  return toRowList(unwrapAnalyticsResponse(response.data, "Failed to retrieve the monthly delivery rate."));
}
