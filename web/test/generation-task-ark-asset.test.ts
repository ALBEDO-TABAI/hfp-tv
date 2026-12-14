import { describe, expect, test } from "bun:test";
import axios from "axios";

import { explainGenerationError, formatGenerationDiagnostics } from "../src/lib/generation-error";
import { prepareBackendGenerationTask, submitBackendGenerationTask } from "../src/services/api/generation-task";
import { apiClient } from "../src/services/api/request";
import { createModelChannel, defaultConfig, encodeChannelModel } from "../src/stores/use-config-store";

function agentPlanImageConfig() {
    const channel = createModelChannel({
        id: "ark-plan-image",
        name: "Ark Plan Seedream",
        baseUrl: "https://ark.cn-beijing.volces.com/api/plan/v3",
        apiKey: "test-key",
        interfaceType: "volcengine-ark-agent-plan-image",
        models: ["doubao-seedream-4-0-250828"],
        modelProfiles: [{
            model: "doubao-seedream-4-0-250828",
            capability: "image",
            protocol: "volcengine-ark-agent-plan-image",
            billingMode: "fixed_request",
            unitPriceMicrocredits: 1,
        }],
    });
    const model = encodeChannelModel(channel.id, "doubao-seedream-4-0-250828");
    return { ...defaultConfig, channels: [channel], model, baseUrl: channel.baseUrl, interfaceType: channel.interfaceType };
}

function agentPlanVideoConfig() {
    const channel = createModelChannel({
        id: "ark-plan-video",
        name: "Ark Plan Seedance",
        baseUrl: "https://ark.cn-beijing.volces.com/api/plan/v3",
        apiKey: "test-key",
        interfaceType: "volcengine-ark-agent-plan-video",
        models: ["doubao-seedance-1-5-pro-251215"],
        modelProfiles: [{
            model: "doubao-seedance-1-5-pro-251215",
            capability: "video",
            protocol: "volcengine-ark-agent-plan-video",
            billingMode: "token",
            inputPricePerMillion: 1,
            outputPricePerMillion: 1,
        }],
    });
    const model = encodeChannelModel(channel.id, "doubao-seedance-1-5-pro-251215");
    return { ...defaultConfig, channels: [channel], model, videoModel: model, baseUrl: channel.baseUrl, interfaceType: channel.interfaceType };
}

describe("generation-task ark asset references", () => {
    test("一张参考图上传超时就停止提交，明确告知未开始生成并允许手动重试", async () => {
        const previous = apiClient.defaults.adapter;
        const requests: string[] = [];
        try {
            apiClient.defaults.adapter = async (config) => {
                requests.push(config.url || "");
                throw new axios.AxiosError(`timeout of ${config.timeout}ms exceeded`, "ECONNABORTED", config);
            };
            const failure = await submitBackendGenerationTask({
                mode: "image", prompt: "edit", config: agentPlanImageConfig(),
                referenceImages: [
                    { id: "saved", name: "a.png", type: "image/png", dataUrl: "", storageKey: "resource:res-1" },
                    { id: "local", name: "b.png", type: "image/png", dataUrl: "data:image/png;base64,YQ==" },
                ],
            }).then(() => { throw new Error("不应创建任务"); }, explainGenerationError);
            expect(requests).toEqual(["/resources"]);
            expect(failure.reason).toContain("上传超时");
            expect(failure.reason).toContain("尚未开始生成");
            expect(failure.blockAutomaticRetry).toBe(true);
            const reopened = explainGenerationError({ code: failure.errorCode, message: failure.message });
            expect(reopened.blockManualRetry).toBe(false);
            expect(formatGenerationDiagnostics(reopened)).toContain("错误来源：参考素材上传");
        } finally {
            apiClient.defaults.adapter = previous;
        }
    });

    test("agent plan Seedream image mode does not rewrite references to asset://", async () => {
        const input = await prepareBackendGenerationTask({
            mode: "image",
            prompt: "edit this",
            config: agentPlanImageConfig(),
            referenceImages: [{
                id: "ref-1",
                name: "ref.png",
                type: "image/png",
                url: "https://cdn.example.com/ref.png",
                storageKey: "resource:res-1",
                arkAssetId: "asset-already-synced",
            }],
        });
        const images = (input.input as { referenceImages?: Array<{ url?: string; storageKey?: string }> }).referenceImages || [];
        expect(images).toHaveLength(1);
        expect(images[0]?.url).not.toStartWith("asset://");
        expect(images[0]?.storageKey).toBe("resource:res-1");
    });

    test("agent plan Seedance video mode still prefers asset:// when arkAssetId exists", async () => {
        const input = await prepareBackendGenerationTask({
            mode: "video",
            prompt: "animate this",
            config: agentPlanVideoConfig(),
            referenceImages: [{
                id: "ref-1",
                name: "ref.png",
                type: "image/png",
                url: "https://cdn.example.com/ref.png",
                storageKey: "resource:res-1",
                arkAssetId: "asset-already-synced",
            }],
        });
        const images = (input.input as { referenceImages?: Array<{ url?: string }> }).referenceImages || [];
        expect(images).toHaveLength(1);
        expect(images[0]?.url).toBe("asset://asset-already-synced");
    });
});
