// Gemini Live APIを使用したタクシー配車情報抽出アプリ
// ブラウザのWeb Audio APIを使用して音声入力を取得

import { API_KEY } from './config.js';

interface TaxiInfo {
    依頼者名: string | null;
    依頼者電話番号: string | null;
    地域: string | null;
    乗車指名: string | null;
    乗車電話番号: string | null;
}

interface LogEntry {
    timestamp: string;
    type: string;
    data: any;
}

class TaxiInfoExtractor {
    private apiKey: string = API_KEY || '';
    private websocket: WebSocket | null = null;
    private mediaStream: MediaStream | null = null;
    private audioContext: AudioContext | null = null;
    private isRecording: boolean = false;
    private taxiInfo: TaxiInfo = {
        依頼者名: null,
        依頼者電話番号: null,
        地域: null,
        乗車指名: null,
        乗車電話番号: null
    };
    private logs: LogEntry[] = [];

    constructor() {
        this.initializeUI();
    }

    private initializeUI(): void {
        const btnStart = document.getElementById('btnStart') as HTMLButtonElement;
        const btnStop = document.getElementById('btnStop') as HTMLButtonElement;
        const btnClear = document.getElementById('btnClear') as HTMLButtonElement;
        const apiKeyInput = document.getElementById('apiKey') as HTMLInputElement;

        // .envから読み込んだAPIキーを設定
        if (this.apiKey) {
            apiKeyInput.value = this.apiKey;
            this.logResponse('システム', { message: '.envファイルからAPIキーを読み込みました' });
        } else {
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
            const target = e.target as HTMLInputElement;
            this.apiKey = target.value;
            localStorage.setItem('gemini_api_key', target.value);
        });
    }

    private logResponse(type: string, data: any): void {
        const now = new Date();
        const timestamp = now.toLocaleString('ja-JP', {
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit'
        }) + '.' + now.getMilliseconds().toString().padStart(3, '0');

        const logEntry: LogEntry = { timestamp, type, data };
        this.logs.push(logEntry);
        this.updateLogsDisplay();
    }

    private updateLogsDisplay(): void {
        const logsContainer = document.getElementById('logs') as HTMLDivElement;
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

    private updateTaxiInfoDisplay(): void {
        const updateField = (id: string, value: string | null) => {
            const element = document.getElementById(id) as HTMLDivElement;
            if (value) {
                element.textContent = value;
                element.classList.remove('empty');
            } else {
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

    private updateStatus(message: string, className: string): void {
        const statusElement = document.getElementById('status') as HTMLDivElement;
        statusElement.textContent = message;
        statusElement.className = `status ${className}`;
    }

    private async start(): Promise<void> {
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
            await this.connectToGemini();

            // 音声データの処理を開始
            this.processAudio(source);

            this.isRecording = true;
            this.updateStatus('録音中...', 'recording');
            (document.getElementById('btnStart') as HTMLButtonElement).disabled = true;
            (document.getElementById('btnStop') as HTMLButtonElement).disabled = false;

            this.logResponse('システム', { message: '録音を開始しました' });
        } catch (error: any) {
            console.error('Error starting:', error);
            alert(`エラー: ${error.message}`);
            this.logResponse('エラー', { message: error.message });
        }
    }

    private async connectToGemini(): Promise<void> {
        return new Promise((resolve, reject) => {
            // Gemini Live APIのWebSocketエンドポイント
            const wsUrl = `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${this.apiKey}`;

            this.websocket = new WebSocket(wsUrl);

            this.websocket.onopen = () => {
                this.updateStatus('接続済み', 'connected');
                this.logResponse('接続', { message: 'Gemini Live APIに接続しました' });

                // セッション設定を送信
                this.sendConfig();
                resolve();
            };

            this.websocket.onerror = (error) => {
                console.error('WebSocket error:', error);
                this.logResponse('エラー', { message: 'WebSocket接続エラー' });
                reject(error);
            };

            this.websocket.onmessage = (event) => {
                this.handleWebSocketMessage(event);
            };

            this.websocket.onclose = (event) => {
                const reason = event.code === 1000 ? '正常終了' : `コード: ${event.code}, 理由: ${event.reason || '不明'}`;
                this.updateStatus('切断されました', 'disconnected');
                this.logResponse('接続', { 
                    message: '接続が切断されました',
                    code: event.code,
                    reason: event.reason || '不明',
                    wasClean: event.wasClean
                });
                
                // エラーで切断された場合は停止処理を実行
                if (!event.wasClean && this.isRecording) {
                    this.stop();
                }
            };
        });
    }

    private sendConfig(): void {
        if (!this.websocket) return;

        const config = {
            setup: {
                model: "models/gemini-2.5-flash-native-audio-preview-12-2025",
                generationConfig: {
                    responseModalities: ["TEXT", "AUDIO"]
                },
                inputAudioTranscription: {},
                systemInstruction: {
                    parts: [{
                        text: `あなたはタクシー配車の電話を受けるオペレーターです。
会話から以下の情報を抽出し、適切な関数を呼び出してください：
1. 依頼者名（電話をかけている人の名前）
2. 依頼者電話番号（電話をかけている人の電話番号）
3. 地域（配車先の地域）
4. 乗車指名（実際に乗車する人の名前）
5. 乗車電話番号（実際に乗車する人の電話番号）

重要な指示：
- 会話の中で情報が言及されたら、すぐに関数を呼び出してください
- 情報が訂正された場合（例：「山内様ですね」→「やっぱり斎藤様ですね」）も、関数を呼び出して更新してください
- 会話の文脈を理解し、どの情報が依頼者に関するものか、乗車者に関するものかを正確に判別してください
- 情報が抽出できたら、必ず関数を呼び出してください。テキストでの説明は最小限にしてください。`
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

        this.logResponse('設定送信', { config: JSON.stringify(config, null, 2) });
        this.websocket.send(JSON.stringify(config));
    }

    private processAudio(source: AudioNode): void {
        const processor = this.audioContext!.createScriptProcessor(4096, 1, 1);
        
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
                        mimeType: "audio/pcm",
                        data: base64Audio
                    }
                }
            };

            this.websocket.send(JSON.stringify(message));
        };

        source.connect(processor);
        processor.connect(this.audioContext!.destination);
    }

    private arrayBufferToBase64(buffer: ArrayBuffer): string {
        const bytes = new Uint8Array(buffer);
        let binary = '';
        for (let i = 0; i < bytes.byteLength; i++) {
            binary += String.fromCharCode(bytes[i]);
        }
        return btoa(binary);
    }

    private handleWebSocketMessage(event: MessageEvent): void {
        try {
            const message = JSON.parse(event.data);

            // サーバーからのエラーメッセージを確認
            if (message.error) {
                this.logResponse('サーバーエラー', { error: message.error });
                return;
            }

            // setupCompleteメッセージの確認
            if (message.setupComplete) {
                this.logResponse('システム', { message: 'セッション設定が完了しました' });
            }

            // toolCallメッセージの処理（Function Calling）
            if (message.toolCall?.functionCalls) {
                for (const functionCall of message.toolCall.functionCalls) {
                    this.handleFunctionCall(functionCall);
                }
            }

            // 音声入力の転写（最小限のログ）
            if (message.serverContent?.inputTranscription?.text) {
                const transcription = message.serverContent.inputTranscription.text;
                // ログには表示しない（コンソールのみ）
                console.log('音声転写:', transcription);
            }

            // テキストレスポンス（最小限のログ）
            if (message.serverContent?.modelTurn?.parts) {
                for (const part of message.serverContent.modelTurn.parts) {
                    // Function Callingの処理（parts内のfunctionCall）
                    if (part.functionCall) {
                        this.handleFunctionCall(part.functionCall);
                    }
                    
                    // テキストレスポンスはコンソールのみ（ログには表示しない）
                    if (part.text) {
                        console.log('AIレスポンス:', part.text);
                        // JSON形式の情報を抽出
                        this.extractInfoFromText(part.text);
                    }
                }
            }
        } catch (error: any) {
            console.error('Error parsing message:', error);
            this.logResponse('エラー', { message: 'メッセージの解析エラー', error: error.message });
        }
    }

    private extractInfoFromText(text: string): void {
        // JSON形式の情報を抽出を試みる
        try {
            const jsonMatch = text.match(/\{[\s\S]*\}/);
            if (jsonMatch) {
                const jsonData = JSON.parse(jsonMatch[0]);
                if (jsonData.依頼者名) this.updateTaxiInfo('依頼者名', jsonData.依頼者名);
                if (jsonData.依頼者電話番号) this.updateTaxiInfo('依頼者電話番号', jsonData.依頼者電話番号);
                if (jsonData.地域) this.updateTaxiInfo('地域', jsonData.地域);
                if (jsonData.乗車指名) this.updateTaxiInfo('乗車指名', jsonData.乗車指名);
                if (jsonData.乗車電話番号) this.updateTaxiInfo('乗車電話番号', jsonData.乗車電話番号);
            }
        } catch (e) {
            // JSON抽出に失敗した場合は無視
        }
    }

    private handleFunctionCall(functionCall: any): void {
        const functionName = functionCall.name;
        const args = functionCall.args || {};

        this.logResponse('関数呼び出し', {
            関数名: functionName,
            引数: args
        });

        // 関数を実行
        if (functionName === 'update_requestor_name') {
            this.updateTaxiInfo('依頼者名', args.name);
        } else if (functionName === 'update_requestor_phone') {
            this.updateTaxiInfo('依頼者電話番号', args.phone);
        } else if (functionName === 'update_area') {
            this.updateTaxiInfo('地域', args.area);
        } else if (functionName === 'update_passenger_name') {
            this.updateTaxiInfo('乗車指名', args.name);
        } else if (functionName === 'update_passenger_phone') {
            this.updateTaxiInfo('乗車電話番号', args.phone);
        }

        // 関数の実行結果を送信
        if (this.websocket && this.websocket.readyState === WebSocket.OPEN) {
            const response = {
                toolResponse: {
                    functionResponses: [{
                        name: functionName,
                        response: { status: 'success' }
                    }]
                }
            };
            this.websocket.send(JSON.stringify(response));
        }
    }

    private updateTaxiInfo(field: keyof TaxiInfo, value: string): void {
        if (!value || value.trim() === '') return;
        
        if (this.taxiInfo[field] !== value) {
            const oldValue = this.taxiInfo[field];
            this.taxiInfo[field] = value;
            this.updateTaxiInfoDisplay();
            
            // 情報更新を強調表示
            this.logResponse('✅ 情報抽出', {
                項目: field,
                値: value,
                変更前: oldValue || '未入力'
            });
        }
    }

    private stop(): void {
        this.isRecording = false;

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
        (document.getElementById('btnStart') as HTMLButtonElement).disabled = false;
        (document.getElementById('btnStop') as HTMLButtonElement).disabled = true;

        this.logResponse('システム', { message: '録音を停止しました' });
    }

    private clearLogs(): void {
        this.logs = [];
        this.updateLogsDisplay();
    }
}

// アプリケーションを初期化
document.addEventListener('DOMContentLoaded', () => {
    new TaxiInfoExtractor();
});
