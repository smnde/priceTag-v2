const puppeteer = require("puppeteer");
const readline = require("readline");
const path = require("path");
const fs = require("fs");
const csv = require("csv-parser");

const PDF_DIR = "hasil-label";
const JSON_DIR = "data-json";

// --- FUNGSI BARU: Duplikasi label sesuai jumlah stok ---
const expandLabelsByStock = (labels) => {
    const expanded = [];
    labels.forEach(label => {
        const count = parseInt(label.stock) || 1; // Default 1 kalo stok kosong/0
        for (let i = 0; i < count; i++) {
            expanded.push(label);
        }
    });
    return expanded;
};

const chunkArray = (array, size) => {
    const chunkedArr = [];
    for (let i = 0; i < array.length; i += size) {
        chunkedArr.push(array.slice(i, i + size));
    }
    return chunkedArr;
};

const generateHtml = (labels) => {
    const style = `
        @media print {
            @page { size: A4 landscape; margin: 0; }
            body { font-family: 'Poppins', sans-serif; background-color: #fff; margin: 0; }
            .page {
                width: 29.7cm; height: 21cm; box-sizing: border-box;
                padding: 1.5cm; page-break-after: always;
                display: grid; grid-template-columns: repeat(3, 8.7cm);
                grid-template-rows: repeat(3, 5.7cm); gap: 0.5cm;
                align-items: center; justify-content: center;
            }
            .page:last-child { page-break-after: avoid; }
            .label {
                width: 8.9cm; height: 5.7cm; border: 1px solid #000;
                border-radius: 4px; box-sizing: border-box; padding: 0.4cm;
                display: flex; flex-direction: column; justify-content: space-between;
                page-break-inside: avoid; background-color: #ffffff; overflow: hidden;
            }
            .product-name {
                font-size: 14pt; font-weight: bold; background-color: #0da11aff;
                color: #fff; text-align: center; margin: -0.4cm -0.4cm 0.2cm -0.4cm;
                padding: 0.2cm 0; line-height: 1.3;
            }
            .spec-box { padding: 0.2cm; font-size: 10pt; font-weight: bold; line-height: 1.4; color: #333; flex-grow: 1; }
            .price {
                font-size: 13pt; font-weight: bold; background-color: #0da11aff;
                color: #fff; text-align: center; margin: 0.2cm -0.4cm -0.4cm -0.4cm;
                padding: 0.2cm 0; border-bottom-left-radius: 4px; border-bottom-right-radius: 4px;
            }
        }
    `;

    const pages = chunkArray(labels, 9);
    const pageHtml = pages.map(pageLabels => `
        <div class="page">
            ${pageLabels.map(label => `
                <div class="label">
                    <div class="product-name">${label.name}</div>
                    <div class="spec-box">
                        ${label.description.split("\n").map(line => `<div>${line}</div>`).join("")}
                    </div>
                    <div class="price">RP ${new Intl.NumberFormat("id-ID").format(label.price)},-</div>
                </div>
            `).join("")}
        </div>
    `).join("");

    return `<html><head><style>${style}</style><link href="https://fonts.googleapis.com/css2?family=Poppins:wght@400;700&display=swap" rel="stylesheet"></head><body>${pageHtml}</body></html>`;
};

const getOutputFileName = async (rl, defaultPrefix) => {
    let fileName = await new Promise((resolve) => rl.question(`Masukkan Nama File Output (cth: ${defaultPrefix} atau kosongkan untuk otomatis): `, resolve));
    if (fileName.trim() === "") return null;
    return fileName.trim().replace(/\.(pdf|json|csv)$/i, '');
};

const getLabelsFromManualInput = async (rl) => {
    const question = (query) => new Promise((resolve) => rl.question(query, resolve));
    const allLabels = [];
    console.log("\n--- Masukkan data untuk label ---");
    while (true) {
        console.log(`\nLabel #${allLabels.length + 1}`);
        const name = await question("Nama Produk (kosongkan untuk selesai): ");
        if (!name.trim()) break;

        let price;
        do {
            price = parseInt(await question("Harga (angka): "));
        } while (isNaN(price));

        let stock;
        do {
            stock = parseInt(await question("Stok (angka): "));
        } while (isNaN(stock));

        console.log('Deskripsi (pisahkan dengan enter, ketik "done" untuk selesai):');
        let descriptionLines = [];
        while (true) {
            const line = await question("> ");
            if (line.toLowerCase() === "done" || line.trim() === "") break;
            descriptionLines.push(line);
        }
        allLabels.push({ name, price, description: descriptionLines.join("\n"), stock });
    }
    return allLabels;
};

const getLabelsFromJSON = (filePath) => {
    try {
        const data = JSON.parse(fs.readFileSync(filePath, "utf8"));
        return data.map(label => ({ ...label, stock: label.stock !== undefined ? label.stock : 1 }));
    } catch (error) {
        console.error(`❌ Error JSON: ${error.message}`);
        return null;
    }
};

const getLabelsFromCSV = (filePath) => {
    return new Promise((resolve) => {
        const results = [];
        fs.createReadStream(filePath).pipe(csv())
            .on("data", (data) => results.push({
                name: data.name,
                price: parseInt(data.price),
                stock: data.stock ? parseInt(data.stock) : 1,
                description: data.description.replace(/\\n/g, "\n"),
            }))
            .on("end", () => resolve(results))
            .on("error", () => resolve(null));
    });
};

const saveLabelsToJSON = (labels, dir, fileName) => {
    fs.writeFileSync(path.join(dir, fileName), JSON.stringify(labels, null, 4));
};

const getNextFileNumber = (dir, extension) => {
    try {
        const files = fs.readdirSync(dir);
        let max = 0;
        files.forEach(file => {
            const match = file.match(/file(\d+)/);
            if (match) max = Math.max(max, parseInt(match[1]));
        });
        return max + 1;
    } catch { return 1; }
};

async function main() {
    const mode = process.argv[2];
    const filePath = process.argv[3];
    let allLabels = [];
    let outputPdfFileName, outputJsonFileName;

    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    if (!fs.existsSync(PDF_DIR)) fs.mkdirSync(PDF_DIR);
    if (!fs.existsSync(JSON_DIR)) fs.mkdirSync(JSON_DIR);

    switch (mode) {
        case "manual":
            const customFileName = await getOutputFileName(rl, 'data_label');
            allLabels = await getLabelsFromManualInput(rl);
            if (allLabels.length > 0) {
                let base = customFileName || `file${getNextFileNumber(PDF_DIR, '.pdf')}`;
                outputPdfFileName = `${base}.pdf`;
                outputJsonFileName = `${base}.json`;
                saveLabelsToJSON(allLabels, JSON_DIR, outputJsonFileName);
            }
            break;
        case "json":
            if (!filePath) return console.log("File JSON mana?");
            allLabels = getLabelsFromJSON(filePath);
            outputPdfFileName = `${path.basename(filePath, ".json")}.pdf`;
            break;
        case "csv":
            if (!filePath) return console.log("File CSV mana?");
            allLabels = await getLabelsFromCSV(filePath);
            outputPdfFileName = `${path.basename(filePath, ".csv")}.pdf`;
            break;
        default:
            console.log("Pilih mode: manual, json, atau csv.");
            rl.close();
            return;
    }

    rl.close();
    if (!allLabels || allLabels.length === 0) return;

    // --- PROSES DUPLIKASI DISINI ---
    const labelsToRender = expandLabelsByStock(allLabels);
    console.log(`\nMemproses total ${labelsToRender.length} kartu dari ${allLabels.length} produk...`);

    const browser = await puppeteer.launch({ headless: "new" });
    const page = await browser.newPage();
    await page.setContent(generateHtml(labelsToRender), { waitUntil: "networkidle0" });
    await page.pdf({
        path: path.join(PDF_DIR, outputPdfFileName),
        format: "A4", landscape: true, printBackground: true,
        margin: { top: "0", right: "0", bottom: "0", left: "0" },
    });
    await browser.close();
    console.log(`\n✅ Selesai! File: ${outputPdfFileName}`);
}

main();