require('dotenv').config();
const express = require('express');
const multer = require('multer');
const { OpenAI } = require('openai');
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

// --- ROBUST MULTI-STRATEGY PDF TEXT EXTRACTION ENGINE ---
async function extractPdfText(buffer) {
    let fullText = '';

    try {
        const pdfParse = require('pdf-parse');
        const parsed = await pdfParse(buffer);
        if (parsed && parsed.text && parsed.text.trim().length > 0) {
            console.log(`[PDF ENGINE] Extracted ${parsed.text.length} chars via pdf-parse`);
            return parsed.text;
        }
    } catch (e) { }

    try {
        let pdfjsLib;
        try {
            pdfjsLib = require('pdfjs-dist/legacy/build/pdf.js');
        } catch (e1) {
            pdfjsLib = await import('pdfjs-dist/legacy/build/pdf.mjs');
        }
        if (pdfjsLib && pdfjsLib.default) pdfjsLib = pdfjsLib.default;

        const loadingTask = pdfjsLib.getDocument({
            data: new Uint8Array(buffer),
            useSystemFonts: true,
            disableFontFace: true
        });
        const pdf = await loadingTask.promise;
        for (let i = 1; i <= pdf.numPages; i++) {
            const page = await pdf.getPage(i);
            const content = await page.getTextContent();
            const pageText = content.items.map(item => item.str).join(' ');
            fullText += pageText + '\n';
        }
        console.log(`[PDF ENGINE] Extracted ${fullText.length} chars via pdfjs-dist`);
        return fullText;
    } catch (err) {
        console.error("[PDF ENGINE ERROR]", err.message);
        return '';
    }
}

const app = express();

const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        const dir = 'uploads/';
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
        cb(null, dir);
    },
    filename: (req, file, cb) => {
        cb(null, file.originalname);
    }
});
const upload = multer({ storage: storage }).single('image');

app.use(express.json());
app.use(express.static('.'));
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

// --- MASTER CATALOG DICTIONARY INITIALIZATION ---
let catalogData = "{}";
const canonicalSkuLookup = new Map();

function buildInsensitiveValidationIndex(node) {
    if (!node || typeof node !== 'object') return;
    if (node.sku && typeof node.sku === 'string') {
        const originalSku = node.sku.trim();
        const ultraCleanKey = originalSku.toUpperCase().replace(/[\s\-\/*]/g, '');
        canonicalSkuLookup.set(ultraCleanKey, originalSku);
    }
    for (let key in node) {
        if (node.hasOwnProperty(key)) buildInsensitiveValidationIndex(node[key]);
    }
}

try {
    const rawCatalog = fs.readFileSync('./catalog.json', 'utf8');
    let parsedCatalog = [];
    try {
        parsedCatalog = JSON.parse(rawCatalog);
    } catch (e) {
        const blocks = rawCatalog.match(/\{[^{}]*\"sku\"\s*:[^{}]*\}/g) || [];
        blocks.forEach(block => {
            const sku_m = block.match(/\"sku\"\s*:\s*\"([^\"]+)\"/);
            if (sku_m) parsedCatalog.push({ sku: sku_m[1] });
        });
    }
    catalogData = JSON.stringify(parsedCatalog);
    buildInsensitiveValidationIndex(parsedCatalog);
    console.log(`[CATALOG ENGINE] Index Synced. Loaded ${canonicalSkuLookup.size} SKUs.`);
} catch (err) {
    console.error("CRITICAL ERROR: catalog.json cannot be indexed.");
}

// --- MULTILINGUAL COLOR ALIAS MAP & SKU NORMALIZATION MATRIX ---
const COLOR_ALIAS_MAP = {
    // BLUE
    'BLUE': 'BS', 'BS': 'BS', 'BLUE SHAKER': 'BS', 'BLUE_SHAKER': 'BS',
    'AZUL': 'BS', 'AZUL SHAKER': 'BS', 'BLEU': 'BS', 'BLEU SHAKER': 'BS', '藍': 'BS', '蓝': 'BS', '藍色': 'BS',
    // WHITE
    'WHITE': 'DW', 'DW': 'DW', 'NW': 'DW', 'NEW WHITE': 'DW', 'NEW WHITE SHAKER': 'DW', 'NEW_WHITE': 'DW',
    'BLANCO': 'DW', 'BLANCO SHAKER': 'DW', 'NUEVO BLANCO': 'DW', 'BLANC': 'DW', '白': 'DW', '白色': 'DW',
    // GREY / GRAY
    'GREY': 'GS', 'GRAY': 'GS', 'GS': 'GS', 'GREY SHAKER': 'GS', 'GRAY SHAKER': 'GS',
    'GRIS': 'GS', 'GRIS SHAKER': 'GS', '灰': 'GS', '灰色': 'GS',
    // CREAM
    'CREAM': 'SC', 'SC': 'SC', 'SLIM CREAM': 'SC', 'SLIM_CREAM': 'SC',
    'CREMA': 'SC', 'CRÈME': 'SC', 'CREME': 'SC', '奶油': 'SC', '奶油色': 'SC',
    // JAVA
    'JAVA': 'SJ', 'SJ': 'SJ', 'SLIM JAVA': 'SJ', 'SLIM_JAVA': 'SJ',
    'CAFÉ': 'SJ', 'CAFE': 'SJ', 'JAVA SHAKER': 'SJ', '咖啡': 'SJ', '咖啡色': 'SJ',
    // SUNNY
    'SMS': 'SMS', 'SUNNY': 'SMS', 'SUNNY MAPLE': 'SMS', 'SUNNY_MAPLE': 'SMS',
    'SOLEIL': 'SMS', 'SOL': 'SMS', 'ARCE': 'SMS', 'ÉRABLE': 'SMS', '枫木': 'SMS',
    // CINDER
    'CDSH': 'CDSH', 'CINDER': 'CDSH', 'CINDER GREY': 'CDSH', 'CINDER GRAY': 'CDSH',
    'CENIZA': 'CDSH', 'CENDRE': 'CDSH', '灰烬': 'CDSH'
};

const SKU_DIRECT_OVERRIDES = {
    "FILLER336": "WF36", "FILLER3036": "WF36", "FILLER36": "WF36", "F336": "WF36",
    "AC-WF330": "WF36", "WF330": "WF36", "FILLER342": "WF42", "WF342": "WF42",
    "FILLER396": "F3 96", "F396": "F3 96", "F11/296": "F11/2 96",
    "COVE MOLDING 8": "COV", "COVE MOLDING": "COV", "COVEMOLDING8": "COV", "COVEMOLDING": "COV", "COV8": "COV",
    "SM8": "SM", "TK8": "TK", "QR8": "QRM",
    "VDB15-3": "VDB15", "VDB18-3": "VDB18", "VDB21-3": "VDB21", "VDB24-3": "VDB24",
    "DB12-3": "DB12", "DB15-3": "DB15", "DB18-3": "DB18", "DB21-3": "DB21", "DB24-3": "DB24", "DB30-3": "DB30", "DB36-3": "DB36",
    "CM4-1/2": "CM 4 1/2", "CM2-1/2": "CM 2 1/2"
};

function parseColorAndSku(rawCode, defaultPrefix = "DW") {
    if (!rawCode) return { color: defaultPrefix.toUpperCase(), sku: "" };

    let str = rawCode.trim().toUpperCase();
    let extractedColor = defaultPrefix.toUpperCase();

    for (const [alias, colorCode] of Object.entries(COLOR_ALIAS_MAP)) {
        if (str.startsWith(alias + '-') || str.startsWith(alias + '_') || str.startsWith(alias + ' ')) {
            extractedColor = colorCode;
            str = str.substring(alias.length + 1).trim();
            break;
        }
    }

    const prefixMatch = str.match(/^([A-Z\s_]+)[-_\s]+(.+)$/);
    if (prefixMatch) {
        const potentialColor = prefixMatch[1].trim();
        if (COLOR_ALIAS_MAP[potentialColor]) {
            extractedColor = COLOR_ALIAS_MAP[potentialColor];
            str = prefixMatch[2].trim();
        }
    }

    let sku = str.replace(' KIT', '').trim();

    if (SKU_DIRECT_OVERRIDES[sku]) {
        sku = SKU_DIRECT_OVERRIDES[sku];
    } else {
        const cleanKey = sku.replace(/[\s\-\/*]/g, '');
        if (SKU_DIRECT_OVERRIDES[cleanKey]) {
            sku = SKU_DIRECT_OVERRIDES[cleanKey];
        } else if (/^(SM|TK|BF3|BF6|COV|QR|QRM|CM)\d+$/.test(cleanKey)) {
            const baseLetters = cleanKey.match(/^([A-Z]+)/)[1];
            sku = (baseLetters === 'QR') ? 'QRM' : baseLetters;
        }
    }

    const cleanLookupKey = sku.replace(/[\s\-\/*]/g, '');

    if (canonicalSkuLookup.has(cleanLookupKey)) {
        sku = canonicalSkuLookup.get(cleanLookupKey);
    } else if (canonicalSkuLookup.has('AC' + cleanLookupKey)) {
        sku = canonicalSkuLookup.get('AC' + cleanLookupKey);
    }

    if (sku.toUpperCase().startsWith('AC-') || sku.toUpperCase().startsWith('AC')) {
        const cleanBase = sku.replace(/^AC-?/i, '').trim();
        const isAccessory = /^(WF|BF|COV|CM|F3|F1|TK|SM|QR)/i.test(cleanBase);
        if (!isAccessory) {
            sku = cleanBase;
        }
    }

    return { color: extractedColor, sku: sku };
}

// --- HELPER: AUTO-SPLIT PANTRY & OVEN SKUs INTO BOX A & BOX B ---
function processItemSplits(items) {
    if (!Array.isArray(items)) return items;
    const result = [];

    items.forEach(item => {
        const rawCode = (item.code || item.sku || '').toUpperCase().trim();
        const qty = parseInt(item.qty || item.quantity) || 1;

        if (!rawCode) return;

        const parsed = parseColorAndSku(rawCode, item.color || "DW");
        const cleanSku = parsed.sku.replace(/^(DW|SC|GS|BS|SMS|SJ|CDSH)-?/, '');

        const isExplicitBox = rawCode.endsWith('-A') || rawCode.endsWith('-B') || /[A-B]$/.test(rawCode);

        const isPantry = /^P\d{4}/.test(cleanSku);
        const isOven = cleanSku.startsWith('OC');

        if ((isPantry || isOven) && !isExplicitBox) {
            const codeA = `${parsed.color}-${parsed.sku}-A`;
            const codeB = `${parsed.color}-${parsed.sku}-B`;

            result.push({
                ...item,
                code: codeA,
                sku: `${parsed.sku}-A`,
                color: parsed.color,
                qty: qty
            });
            result.push({
                ...item,
                code: codeB,
                sku: `${parsed.sku}-B`,
                color: parsed.color,
                qty: qty
            });
        } else {
            result.push({
                ...item,
                code: `${parsed.color}-${parsed.sku}`,
                sku: parsed.sku,
                color: parsed.color,
                qty: qty
            });
        }
    });

    return result;
}

function parsePdfTextLocally(rawText, stylePrefix = "DW") {
    if (!rawText || typeof rawText !== 'string') return [];

    const lines = rawText.split('\n');
    const aggregationMap = new Map();

    for (let line of lines) {
        const lineClean = line.trim();
        if (!lineClean) continue;

        const tokens = lineClean.split(/[\s,\t]+/);
        if (!tokens || tokens.length === 0) continue;

        let skuIdx = -1;
        let parsedResult = null;

        for (let idx = 0; idx < tokens.length; idx++) {
            let token = tokens[idx].trim();
            let parsed = parseColorAndSku(token, stylePrefix);
            let cleanKey = parsed.sku.replace(/[\s\-\/*]/g, '').toUpperCase();

            if (cleanKey && (canonicalSkuLookup.has(cleanKey) || canonicalSkuLookup.has('AC' + cleanKey))) {
                skuIdx = idx;
                parsedResult = parsed;
                break;
            }
        }

        if (skuIdx === -1 || !parsedResult || !parsedResult.sku) continue;

        let qty = null;
        for (let idx = 0; idx < tokens.length; idx++) {
            if (idx === skuIdx) continue;
            let token = tokens[idx];
            let match = token.match(/^(?:QTY[:=]?)?[xX]?(\d+)(?:ea|EA|x|X)?$/);
            if (match) {
                if (/[xXeaEAQTYqty]/.test(token)) {
                    qty = parseInt(match[1]);
                    break;
                }
            }
        }

        if (qty === null) {
            if (skuIdx + 1 < tokens.length && /^\d+$/.test(tokens[skuIdx + 1])) {
                qty = parseInt(tokens[skuIdx + 1]);
            } else if (skuIdx - 1 >= 0 && /^\d+$/.test(tokens[skuIdx - 1])) {
                qty = parseInt(tokens[skuIdx - 1]);
            } else {
                qty = 1;
            }
        }

        if (!qty || qty <= 0 || qty > 500) qty = 1;

        const fullCode = `${parsedResult.color}-${parsedResult.sku}`;
        if (/DISH|IQ5|CKT|STOVE|REF|COOK|RANGE|FRIDGE/.test(fullCode.toUpperCase())) continue;

        if (aggregationMap.has(fullCode)) {
            let existing = aggregationMap.get(fullCode);
            existing.qty += qty;
        } else {
            aggregationMap.set(fullCode, {
                code: fullCode,
                qty: qty,
                boxes: [],
                reasoning: "Local Deterministic Catalog & Pattern Parser"
            });
        }
    }

    const rawList = Array.from(aggregationMap.values());
    return processItemSplits(rawList);
}

// --- MULTILINGUAL AI CHATBOT ROUTE ---
app.post('/api/chat', async (req, res) => {
    try {
        const { message, history = [], targetLanguage } = req.body;

        if (!message) {
            return res.status(400).json({ error: "Message prompt is required." });
        }

        const systemMessage = {
            role: "system",
            content: `You are an intelligent, supportive, and multilingual Cabinet AI Assistant created for a diverse team.
Master Catalog context: ${catalogData}.

INSTRUCTIONS:
1. Detect the user's spoken or written language automatically (English, Spanish, French, Chinese, Vietnamese, Arabic, Tagalog, etc.) OR respond in the requested language: ${targetLanguage || 'auto-detect'}.
2. Always respond fluently, accurately, and politely in the user's active language.
3. Help the team analyze cabinet SKUs, dimensions, assembly status, stock questions, palletization details, and order processing steps.
4. Keep answers concise, direct, and prioritized for fast readability on mobile or desktop.`
        };

        const formattedHistory = Array.isArray(history) ? history.map(msg => ({
            role: msg.role === 'user' ? 'user' : 'assistant',
            content: msg.content
        })) : [];

        const messagesPayload = [
            systemMessage,
            ...formattedHistory,
            { role: "user", content: message }
        ];

        const response = await openai.chat.completions.create({
            model: "gpt-4o",
            messages: messagesPayload,
            temperature: 0.3
        });

        const reply = response.choices[0].message.content;
        res.json({ reply, success: true });

    } catch (err) {
        console.error("[CHAT API ERROR]", err.message);
        res.status(500).json({ error: "Failed to process multilingual chat prompt: " + err.message });
    }
});

app.post('/analyze', (req, res) => {
    upload(req, res, async function (err) {
        if (err) return res.status(400).json({ error: "File upload error: " + err.message });

        try {
            let filePath = req.file ? req.file.path : null;
            let originalName = req.file ? req.file.originalname : req.body.fileName;
            let mimetype = req.file ? req.file.mimetype : '';

            if (!filePath && originalName) {
                filePath = path.join('uploads', originalName);
                mimetype = originalName.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'image/jpeg';
            }

            if (!filePath || !fs.existsSync(filePath)) {
                return res.status(400).json({ error: `Document file "${originalName || ''}" not found on server disk.` });
            }

            const stylePrefix = req.body.prefix || "DW";
            const isPdf = (mimetype === 'application/pdf') || (originalName && originalName.toLowerCase().endsWith('.pdf'));
            let openAiPayload;

            if (isPdf) {
                const dataBuffer = fs.readFileSync(filePath);
                const rawText = await extractPdfText(dataBuffer);

                console.log(`[SCAN LOG] PDF "${originalName}" extracted text length: ${rawText ? rawText.trim().length : 0} characters`);

                if (rawText && rawText.trim().length >= 5) {
                    const localResults = parsePdfTextLocally(rawText, stylePrefix);
                    if (localResults && localResults.length > 0) {
                        console.log(`[PDF SCANNER] Local Algorithm parsed ${localResults.length} items from PDF text.`);
                        return res.json({ cabinets: localResults, scan_method: "LOCAL_DETERMINISTIC_ALGORITHM" });
                    }

                    openAiPayload = {
                        model: "gpt-4o",
                        response_format: { type: "json_object" },
                        messages: [
                            {
                                role: "system",
                                content: `You are a professional Cabinetry Invoice and Sales List Extraction Engine supporting international and multilingual documents. Master Catalog: ${catalogData}. Extract all valid cabinet lines from text regardless of document language (English, Spanish, French, Chinese, etc.) and map item descriptions accurately to matching catalog SKUs. Respond in JSON format only matching this schema: {"document_type": "SALES_LIST", "cabinets": [{"code": "${stylePrefix}-SKU", "qty": 1, "boxes": [], "reasoning": "PDF Multilingual Extraction"}]}`
                            },
                            { role: "user", content: `Process this cabinetry invoice text data in JSON format:\n\n${rawText}` }
                        ]
                    };
                } else {
                    console.log(`[PDF ENGINE] No typed text in "${originalName}". Converting PDF page to Image using Python...`);
                    try {
                        const outputPngPath = path.join('uploads', originalName + '_converted.png');

                        let pyCmd = 'python';
                        try { execSync('python --version', { stdio: 'ignore' }); } catch (e) { pyCmd = 'py'; }

                        execSync(`${pyCmd} pdf_convert.py "${filePath}" "${outputPngPath}"`);

                        if (!fs.existsSync(outputPngPath)) {
                            throw new Error("Converted PNG image was not created.");
                        }

                        const base64Image = fs.readFileSync(outputPngPath, { encoding: 'base64' });

                        openAiPayload = {
                            model: "gpt-4o",
                            response_format: { type: "json_object" },
                            messages: [
                                {
                                    role: "system",
                                    content: `You are a professional Cabinetry Spatial Mapping Engine supporting multilingual blueprints. Master Catalog: ${catalogData}. Respond in JSON format only matching this schema: {"document_type": "FLOOR_PLAN", "cabinets": [{"code": "PREFIX-SKU", "qty": 1, "boxes": [{"top": "10%", "left": "5%", "width": "5%", "height": "5%"}], "reasoning": "Blueprint vision scan"}]}`
                                },
                                {
                                    role: "user",
                                    content: [
                                        { type: "text", text: "Process this cabinetry layout file and output the detected items in JSON format." },
                                        { type: "image_url", image_url: { url: `data:image/png;base64,${base64Image}`, detail: "high" } }
                                    ]
                                }
                            ]
                        };
                    } catch (convErr) {
                        return res.status(400).json({
                            error: `Failed to process scanned PDF: ${convErr.message}. Make sure 'pip install pymupdf' is installed and 'pdf_convert.py' exists.`
                        });
                    }
                }
            } else {
                const base64Image = fs.readFileSync(filePath, { encoding: 'base64' });
                openAiPayload = {
                    model: "gpt-4o",
                    response_format: { type: "json_object" },
                    messages: [
                        {
                            role: "system",
                            content: `You are a professional Cabinetry Spatial Mapping Engine supporting multilingual annotations. Master Catalog: ${catalogData}. Respond in JSON format only matching this schema: {"document_type": "FLOOR_PLAN", "cabinets": [{"code": "PREFIX-SKU", "qty": 1, "boxes": [{"top": "10%", "left": "5%", "width": "5%", "height": "5%"}], "reasoning": "Blueprint vision scan"}]}`
                        },
                        {
                            role: "user",
                            content: [
                                { type: "text", text: "Process this cabinetry layout file and output the detected items in JSON format." },
                                { type: "image_url", image_url: { url: `data:image/jpeg;base64,${base64Image}`, detail: "high" } }
                            ]
                        }
                    ]
                };
            }

            const response = await openai.chat.completions.create(openAiPayload);
            const aiOutput = JSON.parse(response.choices[0].message.content);
            const aggregationMap = new Map();

            (aiOutput.cabinets || []).forEach(item => {
                let parsed = parseColorAndSku(item.code || '', stylePrefix);
                let structuralFinalCode = `${parsed.color}-${parsed.sku}`;
                let extractedBoxes = item.boxes || [];
                if (aggregationMap.has(structuralFinalCode)) {
                    let existingItem = aggregationMap.get(structuralFinalCode);
                    existingItem.qty += parseInt(item.qty) || 1;
                    if (Array.isArray(extractedBoxes)) existingItem.boxes.push(...extractedBoxes);
                } else {
                    aggregationMap.set(structuralFinalCode, {
                        code: structuralFinalCode, qty: parseInt(item.qty) || 1,
                        boxes: Array.isArray(extractedBoxes) ? extractedBoxes : [],
                        reasoning: item.reasoning || 'Unified mapping validation'
                    });
                }
            });

            const rawAiList = Array.from(aggregationMap.values()).filter(item => !/DISH|IQ5|CKT|STOVE|REF|COOK|RANGE|FRIDGE/.test(item.code) && !item.code.includes("MISSING"));
            const finalCabinets = processItemSplits(rawAiList);

            res.json({ cabinets: finalCabinets });
        } catch (error) { res.status(500).json({ error: error.message }); }
    });
});

app.post('/push', async (req, res) => {
    const { items } = req.body;
    const { FISHBOWL_HOST, FISHBOWL_PORT, FISHBOWL_USER, FISHBOWL_PASS, FISHBOWL_DEFAULT_SO } = process.env;
    let token = null;
    try {
        const fallbackOrderNum = FISHBOWL_DEFAULT_SO || "10001";
        const loginRes = await fetch(`http://${FISHBOWL_HOST}:${FISHBOWL_PORT}/api/login`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ appName: "CabinetAI", appId: 1001, username: FISHBOWL_USER, password: FISHBOWL_PASS })
        });
        const loginData = await loginRes.json(); token = loginData.token;
        if (!token) throw new Error("Handshake credentials rejected.");
        const searchRes = await fetch(`http://${FISHBOWL_HOST}:${FISHBOWL_PORT}/api/sales-orders?num=${fallbackOrderNum}`, { headers: { 'Authorization': `Bearer ${token}` } });
        const orderArray = await searchRes.json(); const order = orderArray ? orderArray[0] : null;
        if (!order) throw new Error(`Target open order not reached.`);
        order.items = [...(order.items || []), ...items.map(i => ({ productNumber: i.code, quantity: i.qty, uomCode: "ea", itemType: 10 }))];
        await fetch(`http://${FISHBOWL_HOST}:${FISHBOWL_PORT}/api/sales-orders`, { method: 'POST', headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(order) });
        res.json({ success: true, message: `Successfully pushed items into Fishbowl!` });
    } catch (err) { res.status(500).json({ success: false, error: err.message }); }
    finally { if (token) fetch(`http://${FISHBOWL_HOST}:${FISHBOWL_PORT}/api/logout`, { method: 'POST', headers: { 'Authorization': `Bearer ${token}` } }); }
});

// --- WORKSPACE STAGING ENDPOINTS ---
app.post(['/api/stage-workspace', '/api/stage-order'], (req, res) => {
    try {
        const payload = req.body;

        let itemsOnly = Array.isArray(payload) ? payload : (payload.items || []);
        itemsOnly = processItemSplits(itemsOnly.map(i => ({ ...i, code: `${i.color ? i.color + '-' : ''}${i.sku}` })));

        const stagedPayload = Array.isArray(payload) ? itemsOnly : { ...payload, items: itemsOnly };

        fs.writeFileSync('./staged_workspace.json', JSON.stringify(stagedPayload, null, 2), 'utf8');
        fs.writeFileSync('./staged_order.json', JSON.stringify(itemsOnly, null, 2), 'utf8');
        res.json({ success: true });
    } catch (error) { res.status(500).json({ success: false, error: error.message }); }
});

app.get(['/api/stage-workspace', '/api/stage-order'], (req, res) => {
    try {
        if (fs.existsSync('./staged_workspace.json')) {
            res.json(JSON.parse(fs.readFileSync('./staged_workspace.json', 'utf8')));
        } else if (fs.existsSync('./staged_order.json')) {
            res.json({ items: JSON.parse(fs.readFileSync('./staged_order.json', 'utf8')), files: [] });
        } else {
            res.json({ items: [], files: [] });
        }
    } catch (error) { res.status(500).json({ error: error.message }); }
});

app.get('/api/uploaded-files', (req, res) => {
    const dir = './uploads';
    if (!fs.existsSync(dir)) return res.json([]);
    fs.readdir(dir, (err, files) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json(files.filter(f => !f.startsWith('.')).map(f => ({ name: f, url: `/uploads/${f}` })));
    });
});

app.post('/api/upload-file', (req, res) => {
    upload(req, res, function (err) {
        if (err) return res.status(400).json({ error: err.message });
        if (!req.file) return res.status(400).json({ error: "No file uploaded" });
        res.json({ success: true, name: req.file.originalname, url: `/uploads/${req.file.originalname}` });
    });
});

app.delete('/api/uploaded-files/:filename', (req, res) => {
    try {
        const filename = path.basename(req.params.filename);
        const filePath = path.join(__dirname, 'uploads', filename);
        if (fs.existsSync(filePath)) {
            fs.unlinkSync(filePath);
        }
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// --- PALLET PACKING CALCULATOR API (WITH INTENT CLASSIFICATION & DYNAMIC REPACK) ---
app.post('/api/calculate-pallets', async (req, res) => {
    try {
        const payload = req.body;

        let rawItems = Array.isArray(payload) ? payload : (payload.items || []);
        let processedItems = processItemSplits(rawItems.map(i => ({ ...i, code: `${i.color ? i.color + '-' : ''}${i.sku}` })));

        let aiConfig = { force_lie_flat: false, custom_max_h: 70.0, target_pallet_count: null };
        let isPackingInstruction = true;
        let aiExplanation = "Standard 3D spatial packing rules applied.";
        let chatReply = "";
        let aiParseFailed = false;
        let aiParseErrorMessage = "";

        // 1. Analyze prompt intent with GPT-4o if user provided recommendation/chat
        if (payload.ai_recommendation) {
            console.log("--------------------------------------------------");
            console.log("[USER AI PROMPT]:", payload.ai_recommendation);

            if (!process.env.OPENAI_API_KEY) {
                aiParseFailed = true;
                aiParseErrorMessage = "OPENAI_API_KEY is not set on the server (check your .env file).";
                console.error("[AI PARSE ERROR]:", aiParseErrorMessage);
            } else {
                try {
                    const aiParseRes = await openai.chat.completions.create({
                        model: "gpt-4o",
                        response_format: { type: "json_object" },
                        messages: [
                            {
                                role: "system",
                                content: `You are an AI 3D Pallet Packing Copilot & Assistant.
Analyze the user's message.

CRITICAL LANGUAGE RULE: You MUST detect the input language of the user's message and write the "explanation" field strictly in THAT EXACT SAME LANGUAGE.
- If user input is in English (e.g., "max height 25", "lie flat"), reply ONLY in English.
- If user input is in Spanish (e.g., "altura maxima 25"), reply ONLY in Spanish.
- Match the input language for French, Chinese, Vietnamese, etc.

Determine if the user is giving a PACKING OPTIMIZATION INSTRUCTION (e.g. "lie flat", "max height 50", "pack 5 pallet") OR asking a GENERAL QUESTION / CONVERSATIONAL CHAT.

Respond ONLY in JSON format matching this schema:
{
  "is_packing_instruction": boolean,
  "force_lie_flat": boolean,
  "custom_max_h": number (max height in inches, default 70.0),
  "target_pallet_count": number or null,
  "explanation": "Short 1-sentence summary of rule change or chat answer strictly written in the user's input language."
}`
                            },
                            { role: "user", content: payload.ai_recommendation }
                        ]
                    });

                    const parsedAi = JSON.parse(aiParseRes.choices[0].message.content);
                    isPackingInstruction = Boolean(parsedAi.is_packing_instruction);
                    aiConfig = {
                        force_lie_flat: Boolean(parsedAi.force_lie_flat),
                        custom_max_h: parseFloat(parsedAi.custom_max_h) || 70.0,
                        target_pallet_count: parsedAi.target_pallet_count ? parseInt(parsedAi.target_pallet_count) : null
                    };
                    aiExplanation = parsedAi.explanation || "Applied custom packing rules.";
                    chatReply = parsedAi.explanation || "I am ready to assist with pallet packing recommendations.";

                    console.log("[INTENT CLASSIFICATION]:", isPackingInstruction ? "PACKING INSTRUCTION" : "GENERAL CHAT");
                    console.log("[PARSED AI CONFIG]:", JSON.stringify(aiConfig));

                } catch (e) {
                    aiParseFailed = true;
                    aiParseErrorMessage = e.message || "Unknown error contacting the AI service.";
                    console.error("[AI PARSE ERROR]:", aiParseErrorMessage);
                }
            }
        }

        if (aiParseFailed) {
            return res.status(502).json({
                is_repack: false,
                error: "AI recommendation service is unavailable, so your instruction was not applied: " + aiParseErrorMessage
            });
        }

        if (payload.ai_recommendation && !isPackingInstruction) {
            return res.json({
                is_repack: false,
                reply: chatReply
            });
        }

        console.log("[PYTHON ENGINE]: Executing 3D packing calculations...");
        const processedPayload = {
            items: processedItems,
            assembly_mode: payload.assembly_mode || 'flat_pack',
            ai_config: aiConfig
        };

        const uniqueId = Date.now() + '_' + Math.floor(Math.random() * 100000);
        const tempPath = path.join(__dirname, `temp_workspace_${uniqueId}.json`);

        fs.writeFileSync(tempPath, JSON.stringify(processedPayload, null, 2), 'utf8');

        let scriptPath = path.join(__dirname, 'packer_engine.py');
        if (!fs.existsSync(scriptPath)) {
            scriptPath = path.join(__dirname, '..', 'Pallet Calculator', 'packer_engine.py');
        }

        if (!fs.existsSync(scriptPath)) {
            if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
            return res.status(400).json({ error: "Could not find 'packer_engine.py' in project folder." });
        }

        let pyCmd = 'python';
        try { execSync('python --version', { stdio: 'ignore' }); } catch (e) { pyCmd = 'py'; }

        const output = execSync(`${pyCmd} "${scriptPath}" "${tempPath}"`, { encoding: 'utf8' });

        if (fs.existsSync(tempPath)) {
            fs.unlinkSync(tempPath);
        }

        const result = JSON.parse(output);
        res.json({
            ...result,
            is_repack: true,
            ai_explanation: result.ai_explanation || aiExplanation
        });

    } catch (err) {
        console.error("Pallet calculation error:", err.message);
        res.status(500).json({ error: "Pallet computation failed: " + err.message });
    }
});

// --- ROUTE: FETCH LIVE FISHBOWL STOCK ---
app.post('/api/stock-check', async (req, res) => {
    const { skus } = req.body;
    const { FISHBOWL_HOST, FISHBOWL_PORT, FISHBOWL_USER, FISHBOWL_PASS } = process.env;
    let token = null;
    const baseUrl = `http://${FISHBOWL_HOST}:${FISHBOWL_PORT}/api`;

    if (!skus || !skus.length) return res.json({ success: true, stockMap: {} });

    try {
        const loginRes = await fetch(`${baseUrl}/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ appName: "OrderPortalAI", appId: 1001, username: FISHBOWL_USER, password: FISHBOWL_PASS })
        });

        if (!loginRes.ok) throw new Error("Fishbowl server rejected login credentials.");
        const loginData = await loginRes.json();
        token = loginData.token;

        const stockMap = {};
        await Promise.all(skus.map(async (sku) => {
            try {
                const invRes = await fetch(`${baseUrl}/inventory/qty?partNumber=${encodeURIComponent(sku)}`, {
                    headers: { 'Authorization': `Bearer ${token}` }
                });
                if (invRes.ok) {
                    const invData = await invRes.json();
                    stockMap[sku] = {
                        available: invData.qtyAvailable ?? invData.quantityAvailable ?? 0,
                        onHand: invData.qtyOnHand ?? 0
                    };
                } else {
                    stockMap[sku] = { available: 0, onHand: 0, unlisted: true };
                }
            } catch (e) {
                stockMap[sku] = { available: 0, onHand: 0, error: true };
            }
        }));

        res.json({ success: true, stockMap });

    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    } finally {
        if (token) {
            try {
                await fetch(`${baseUrl}/logout`, {
                    method: 'POST',
                    headers: { 'Authorization': `Bearer ${token}` }
                });
            } catch (e) {
                console.error("Fishbowl logout cleanup error:", e.message);
            }
        }
    }
});

// --- LISTEN ON 0.0.0.0 FOR LOCAL NETWORK ACCESS ---
const PORT = process.env.PORT || 3000;
app.listen(PORT, '0.0.0.0', () => console.log(`Cabinet AI Backend Server Running on port ${PORT} (Available on Local Network)`));