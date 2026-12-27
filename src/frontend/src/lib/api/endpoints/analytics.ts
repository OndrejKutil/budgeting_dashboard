/**
 * Analytics API
 * Handles monthly, yearly, and emergency fund analytics
 */

import { apiClient } from '../client';
import type { MonthlyAnalyticsResponse, YearlyAnalyticsResponse, EmergencyFundResponse, HeatmapResponse, YearlyWorthResponse, SpendingForecastResponse } from '../types/responses';

export const analyticsApi = {
    getMonthly: async (params?: { year?: number; month?: number; base_currency?: string }) => {
        const response = await apiClient.get<MonthlyAnalyticsResponse>(
            '/monthly/analytics',
            params as Record<string, string | number | undefined>
        );
        return response.data;
    },

    getSpendingForecast: async (params: { year: number; month: number; base_currency?: string }) => {
        const response = await apiClient.get<SpendingForecastResponse>('/monthly/forecast', params);
        return response.data;
    },

    /** Without one-offs unless `include_one_offs`. */
    getYearly: async (params?: { year?: number; base_currency?: string; include_one_offs?: boolean }) => {
        const response = await apiClient.get<YearlyAnalyticsResponse>(
            '/yearly/analytics',
            params as Record<string, string | number | boolean | undefined>
        );
        return response.data;
    },

    getYearlyWorth: async (params: { year: number; base_currency?: string }) => {
        const response = await apiClient.get<YearlyWorthResponse>('/yearly/worth', params);
        return response.data;
    },

    getEmergencyFund: async (params?: { year?: number; base_currency?: string }) => {
        const response = await apiClient.get<EmergencyFundResponse>(
            '/yearly/emergency-fund',
            params as Record<string, string | number | undefined>
        );
        return response.data;
    },

    getYearlyHeatmap: async (params?: { year?: number; base_currency?: string }) => {
        const response = await apiClient.get<HeatmapResponse>(
            '/yearly/heatmap',
            params as Record<string, string | number | undefined>
        );
        return response.data;
    },
};
