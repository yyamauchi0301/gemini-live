// Gemini Live APIを使用したタクシー配車情報抽出アプリ
// ブラウザのWeb Audio APIを使用して音声入力を取得
import { API_KEY } from './config.js';
class TaxiInfoExtractor {
    constructor() {
        this.apiKey = API_KEY || '';
        this.websocket = null;
        this.mediaStream = null;
        this.audioContext = null;
        this.isRecording = false;
        this.isSetupComplete = false;
        this.pendingAudioSource = null;
        this.currentTranscription = '';
        this.transcriptionTimeout = null;
        this.taxiInfo = {
            依頼者名: null,
            依頼者電話番号: null,
            地域: null,
            乗車指名: null,
            乗車電話番号: null
        };
        this.logs = [];
        this.initializeUI();
    }
    initializeUI() {
        const btnStart = document.getElementById('btnStart');
        const btnStop = document.getElementById('btnStop');
        const btnClear = document.getElementById('btnClear');
        const apiKeyInput = document.getElementById('apiKey');
        // .envから読み込んだAPIキーを設定
        if (this.apiKey) {
            apiKeyInput.value = this.apiKey;
        }
        else {
            // ローカルストレージからAPIキーを読み込み
            const savedApiKey = localStorage.getItem('gemini_api_key');
            if (savedApiKey) {
                apiKeyInput.value = savedApiKey;
                this.apiKey = savedApiKey;
            }
        }
        btnStart.addEventListener('click', () => this.start());
        btnStop.addEventListener('click', () => this.stop());
        btnClear.addEventListener('click', () => this.clearLogs());
        apiKeyInput.addEventListener('change', (e) => {
            const target = e.target;
            this.apiKey = target.value;
            localStorage.setItem('gemini_api_key', target.value);
        });
    }
    logResponse(type, data) {
        const now = new Date();
        const timestamp = now.toLocaleString('ja-JP', {
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit'
        }) + '.' + now.getMilliseconds().toString().padStart(3, '0');
        const logEntry = { timestamp, type, data };
        this.logs.push(logEntry);
        this.updateLogsDisplay();
    }
    updateLogsDisplay() {
        const logsContainer = document.getElementById('logs');
        logsContainer.innerHTML = '';
        // 最新のログから表示（最大50件）
        const recentLogs = this.logs.slice(-50).reverse();
        recentLogs.forEach(log => {
            const logEntry = document.createElement('div');
            logEntry.className = 'log-entry';
            logEntry.innerHTML = `
                <div class="log-timestamp">[${log.timestamp}]</div>
                <div class="log-type">${log.type}</div>
                <div class="log-data">${JSON.stringify(log.data, null, 2)}</div>
            `;
            logsContainer.appendChild(logEntry);
        });
        // 自動スクロール
        logsContainer.scrollTop = 0;
    }
    updateTaxiInfoDisplay() {
        const updateField = (id, value) => {
            const element = document.getElementById(id);
            if (value) {
                element.textContent = value;
                element.classList.remove('empty');
            }
            else {
                element.textContent = '未入力';
                element.classList.add('empty');
            }
        };
        updateField('requestorName', this.taxiInfo.依頼者名);
        updateField('requestorPhone', this.taxiInfo.依頼者電話番号);
        updateField('area', this.taxiInfo.地域);
        updateField('passengerName', this.taxiInfo.乗車指名);
        updateField('passengerPhone', this.taxiInfo.乗車電話番号);
    }
    updateStatus(message, className) {
        const statusElement = document.getElementById('status');
        statusElement.textContent = message;
        statusElement.className = `status ${className}`;
    }
    async start() {
        if (!this.apiKey) {
            alert('APIキーを入力してください');
            return;
        }
        try {
            // マイクへのアクセスを要求
            this.mediaStream = await navigator.mediaDevices.getUserMedia({
                audio: {
                    channelCount: 1,
                    sampleRate: 16000,
                    echoCancellation: true,
                    noiseSuppression: true
                }
            });
            // AudioContextを作成
            this.audioContext = new AudioContext({ sampleRate: 16000 });
            const source = this.audioContext.createMediaStreamSource(this.mediaStream);
            // Gemini Live APIに接続
            this.pendingAudioSource = source;
            await this.connectToGemini();
            // 音声データの処理はsetupComplete受信後に開始
            this.isRecording = true;
            this.updateStatus('録音中...', 'recording');
            document.getElementById('btnStart').disabled = true;
            document.getElementById('btnStop').disabled = false;
        }
        catch (error) {
            console.error('Error starting:', error);
            alert(`エラー: ${error.message}`);
        }
    }
    async connectToGemini() {
        return new Promise((resolve, reject) => {
            // Gemini Live APIのWebSocketエンドポイント
            const wsUrl = `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${this.apiKey}`;
            this.websocket = new WebSocket(wsUrl);
            this.websocket.onopen = () => {
                this.updateStatus('接続済み', 'connected');
                // セッション設定を送信
                this.sendConfig();
                resolve();
            };
            this.websocket.onerror = (error) => {
                console.error('WebSocket error:', error);
                reject(error);
            };
            this.websocket.onmessage = (event) => {
                this.handleWebSocketMessage(event);
            };
            this.websocket.onclose = (event) => {
                this.updateStatus('切断されました', 'disconnected');
                // エラーで切断された場合は停止処理を実行
                if (!event.wasClean && this.isRecording) {
                    this.stop();
                }
            };
        });
    }
    sendConfig() {
        if (!this.websocket)
            return;
        const config = {
            setup: {
                model: "models/gemini-2.5-flash-native-audio-preview-12-2025",
                generationConfig: {
                    responseModalities: ["AUDIO"]
                },
                inputAudioTranscription: {},
                systemInstruction: {
                    parts: [{
                            text: `あなたは音声から情報を抽出するシステムです。会話や応答は一切不要です。

音声入力から以下の情報を検出したら、即座に対応する関数を呼び出してください：
- 名前が聞こえたら update_requestor_name を呼び出す
- 電話番号が聞こえたら update_requestor_phone を呼び出す
- 地域・住所が聞こえたら update_area を呼び出す
- 乗車する人の名前が聞こえたら update_passenger_name を呼び出す
- 乗車する人の電話番号が聞こえたら update_passenger_phone を呼び出す

情報が訂正された場合は、新しい情報で関数を呼び出してください。
テキスト応答は出力しないでください。関数呼び出しのみ行ってください。`
                        }]
                },
                tools: [{
                        functionDeclarations: [
                            {
                                name: "update_requestor_name",
                                description: "依頼者名を更新します",
                                parameters: {
                                    type: "object",
                                    properties: {
                                        name: { type: "string", description: "依頼者の名前" }
                                    },
                                    required: ["name"]
                                }
                            },
                            {
                                name: "update_requestor_phone",
                                description: "依頼者の電話番号を更新します",
                                parameters: {
                                    type: "object",
                                    properties: {
                                        phone: { type: "string", description: "依頼者の電話番号" }
                                    },
                                    required: ["phone"]
                                }
                            },
                            {
                                name: "update_area",
                                description: "配車地域を更新します",
                                parameters: {
                                    type: "object",
                                    properties: {
                                        area: { type: "string", description: "配車先の地域" }
                                    },
                                    required: ["area"]
                                }
                            },
                            {
                                name: "update_passenger_name",
                                description: "乗車する人の名前を更新します",
                                parameters: {
                                    type: "object",
                                    properties: {
                                        name: { type: "string", description: "乗車する人の名前" }
                                    },
                                    required: ["name"]
                                }
                            },
                            {
                                name: "update_passenger_phone",
                                description: "乗車する人の電話番号を更新します",
                                parameters: {
                                    type: "object",
                                    properties: {
                                        phone: { type: "string", description: "乗車する人の電話番号" }
                                    },
                                    required: ["phone"]
                                }
                            }
                        ]
                    }]
            }
        };
        this.websocket.send(JSON.stringify(config));
    }
    processAudio(source) {
        const processor = this.audioContext.createScriptProcessor(4096, 1, 1);
        processor.onaudioprocess = (event) => {
            if (!this.isRecording || !this.websocket || this.websocket.readyState !== WebSocket.OPEN) {
                return;
            }
            const inputData = event.inputBuffer.getChannelData(0);
            // 16-bit PCMに変換
            const pcmData = new Int16Array(inputData.length);
            for (let i = 0; i < inputData.length; i++) {
                const s = Math.max(-1, Math.min(1, inputData[i]));
                pcmData[i] = s < 0 ? s * 0x8000 : s * 0x7FFF;
            }
            // Base64エンコードして送信
            const base64Audio = this.arrayBufferToBase64(pcmData.buffer);
            const message = {
                realtimeInput: {
                    audio: {
                        mimeType: "audio/pcm;rate=16000",
                        data: base64Audio
                    }
                }
            };
            this.websocket.send(JSON.stringify(message));
        };
        source.connect(processor);
        processor.connect(this.audioContext.destination);
    }
    arrayBufferToBase64(buffer) {
        const bytes = new Uint8Array(buffer);
        let binary = '';
        for (let i = 0; i < bytes.byteLength; i++) {
            binary += String.fromCharCode(bytes[i]);
        }
        return btoa(binary);
    }
    async handleWebSocketMessage(event) {
        try {
            let data = event.data;
            // Blobの場合はテキストに変換
            if (data instanceof Blob) {
                data = await data.text();
            }
            const message = JSON.parse(data);
            // サーバーからのエラーメッセージを確認
            if (message.error) {
                this.logResponse('サーバーエラー', { error: message.error });
                return;
            }
            // セットアップ完了
            if (message.setupComplete) {
                this.isSetupComplete = true;
                // setupComplete受信後に音声処理を開始
                if (this.pendingAudioSource) {
                    this.processAudio(this.pendingAudioSource);
                    this.pendingAudioSource = null;
                }
            }
            // 音声入力の転写（ユーザーの発話）- 累積して表示
            if (message.serverContent?.inputTranscription?.text) {
                const transcription = message.serverContent.inputTranscription.text;
                this.currentTranscription += transcription;
                
                // 既存のタイムアウトをクリア
                if (this.transcriptionTimeout) {
                    clearTimeout(this.transcriptionTimeout);
                }
                
                // 500ms入力がなければログに出力
                this.transcriptionTimeout = setTimeout(() => {
                    if (this.currentTranscription.trim()) {
                        this.logResponse('音声認識', { テキスト: this.currentTranscription.trim() });
                        this.currentTranscription = '';
                    }
                }, 500);
            }
            // テキストレスポンス（JSON情報抽出用）
            if (message.serverContent?.modelTurn?.parts) {
                for (const part of message.serverContent.modelTurn.parts) {
                    if (part.text) {
                        // JSON形式の情報を抽出
                        this.extractInfoFromText(part.text);
                    }
                }
            }
            // Function Calling (toolCall形式)
            if (message.toolCall?.functionCalls) {
                for (const fc of message.toolCall.functionCalls) {
                    this.handleFunctionCall(fc);
                }
            }
        }
        catch (error) {
            console.error('Error parsing message:', error);
            this.logResponse('エラー', { message: 'メッセージの解析エラー', error: error.message, rawData: event.data });
        }
    }
    extractInfoFromText(text) {
        // JSON形式の情報を抽出を試みる
        try {
            const jsonMatch = text.match(/\{[\s\S]*\}/);
            if (jsonMatch) {
                const jsonData = JSON.parse(jsonMatch[0]);
                if (jsonData.依頼者名)
                    this.updateTaxiInfo('依頼者名', jsonData.依頼者名);
                if (jsonData.依頼者電話番号)
                    this.updateTaxiInfo('依頼者電話番号', jsonData.依頼者電話番号);
                if (jsonData.地域)
                    this.updateTaxiInfo('地域', jsonData.地域);
                if (jsonData.乗車指名)
                    this.updateTaxiInfo('乗車指名', jsonData.乗車指名);
                if (jsonData.乗車電話番号)
                    this.updateTaxiInfo('乗車電話番号', jsonData.乗車電話番号);
            }
        }
        catch (e) {
            // JSON抽出に失敗した場合は無視
        }
    }
    handleFunctionCall(functionCall) {
        const functionName = functionCall.name;
        const functionId = functionCall.id;
        const args = functionCall.args || {};
        // 関数を実行
        if (functionName === 'update_requestor_name') {
            this.updateTaxiInfo('依頼者名', args.name);
        }
        else if (functionName === 'update_requestor_phone') {
            this.updateTaxiInfo('依頼者電話番号', args.phone);
        }
        else if (functionName === 'update_area') {
            this.updateTaxiInfo('地域', args.area);
        }
        else if (functionName === 'update_passenger_name') {
            this.updateTaxiInfo('乗車指名', args.name);
        }
        else if (functionName === 'update_passenger_phone') {
            this.updateTaxiInfo('乗車電話番号', args.phone);
        }
        // 関数の実行結果を送信
        if (this.websocket && this.websocket.readyState === WebSocket.OPEN) {
            const response = {
                toolResponse: {
                    functionResponses: [{
                            id: functionId,
                            name: functionName,
                            response: { result: 'success' }
                        }]
                }
            };
            this.websocket.send(JSON.stringify(response));
        }
    }
    updateTaxiInfo(field, value) {
        if (this.taxiInfo[field] !== value) {
            this.taxiInfo[field] = value;
            this.updateTaxiInfoDisplay();
            this.logResponse('情報抽出', { [field]: value });
        }
    }
    stop() {
        this.isRecording = false;
        this.isSetupComplete = false;
        this.pendingAudioSource = null;
        // 残っている転写テキストを出力
        if (this.transcriptionTimeout) {
            clearTimeout(this.transcriptionTimeout);
        }
        if (this.currentTranscription.trim()) {
            this.logResponse('音声認識', { テキスト: this.currentTranscription.trim() });
            this.currentTranscription = '';
        }
        if (this.mediaStream) {
            this.mediaStream.getTracks().forEach(track => track.stop());
            this.mediaStream = null;
        }
        if (this.audioContext) {
            this.audioContext.close();
            this.audioContext = null;
        }
        if (this.websocket) {
            this.websocket.close();
            this.websocket = null;
        }
        this.updateStatus('停止しました', 'disconnected');
        document.getElementById('btnStart').disabled = false;
        document.getElementById('btnStop').disabled = true;
    }
    clearLogs() {
        this.logs = [];
        this.updateLogsDisplay();
    }
}
// アプリケーションを初期化
document.addEventListener('DOMContentLoaded', () => {
    new TaxiInfoExtractor();
});
//# sourceMappingURL=app.js.map