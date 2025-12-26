// ==UserScript==
// @name         学信网报告中英替换助手 (v1.8 独立打印增强版)
// @namespace    http://tampermonkey.net/
// @version      1.8
// @description  自动提取学信网报告内容，支持双向编辑修改。内置独立打印功能，不依赖官方按钮，确保生成的英文报告及其样式能完美打印。
// @author       Gemini/wow
// @match        *://www.chsi.com.cn/xlcx/*
// @match        *://my.chsi.com.cn/archive/*
// @grant        none
// ==/UserScript==

(function() {
    'use strict';

    // =========================================================
    // 1. 配置区域
    // =========================================================

    const STYLE_CONFIG = {
        titleSize: "22px",
        labelWidth: "165px",
    };

    const STATIC_LABELS = {
        "姓名": "Name", "性别": "Gender", "出生日期": "Date of Birth",
        "民族": "Ethnicity", "学校名称": "School", "层次": "Level",
        "专业": "Major", "学制": "Length of Schooling", "学历类别": "Category",
        "学习形式": "Form of Learning", "分院": "Campus", "系所": "Department",
        "入学日期": "Date of Admission", "学籍状态": "Student Status",
        "预计毕业日期": "Expected Graduation Date", "毕业日期": "Graduation Date",
        "证书编号": "Certificate No.", "毕（结）业": "Graduation Status",
        "校（院）长": "Principal"
    };

    const AUTO_TRANSLATE_VALUES = {
        "男": "Male", "女": "Female", "汉族": "Han",
        "本科": "Undergraduate", "专科": "Junior College",
        "硕士": "Master", "博士": "Doctor",
        "普通高等教育": "Regular Higher Education",
        "普通全日制": "Regular Full-time", "全日制": "Full-time",
        "在籍（注册学籍）": "On Campus (Registered)",
        "4 年": "4 Years", "3 年": "3 Years", "2 年": "2 Years", "5 年": "5 Years"
    };

    const BOTTOM_NOTES = `
        1. This report is the query result of the student record electronic registration by the Ministry of Education.<br>
        2. If the content of the report is modified, the latest online verification result shall prevail.<br>
        3. Without the consent of the owner of the student record information, this report shall not be used for any purpose against the owner's will.<br>
        4. The validity period of the online verification is set by the report owner (1-6 months) and can be extended before it expires.
    `;

    const REPORT_TITLE = "Online Verification Report of Student Record";

    // =========================================================
    // 2. UI 构建函数 (双按钮)
    // =========================================================

    function createFloatingUI() {
        const container = document.createElement('div');
        container.style.cssText = `
            position: fixed; bottom: 50px; right: 50px; z-index: 9999;
            display: flex; flex-direction: column; gap: 10px;
        `;

        // 通用按钮样式
        const btnStyle = `
            padding: 10px 15px; color: white; border: none; border-radius: 5px;
            cursor: pointer; box-shadow: 0 4px 6px rgba(0,0,0,0.1); font-size: 14px;
            text-align: center;
        `;

        // 按钮1：生成/编辑
        const transBtn = document.createElement('button');
        transBtn.innerText = "生成/编辑英文报告";
        transBtn.style.cssText = btnStyle + "background: #007bff;"; // 蓝色
        transBtn.onclick = openModal;

        // 按钮2：打印
        const printBtn = document.createElement('button');
        printBtn.innerText = "打印当前报告 (Print)";
        printBtn.style.cssText = btnStyle + "background: #17a2b8;"; // 青色
        printBtn.onclick = customPrintReport; // 调用自定义打印函数

        container.appendChild(transBtn);
        container.appendChild(printBtn);
        document.body.appendChild(container);
    }

    // =========================================================
    // 3. 核心功能：独立打印引擎
    // =========================================================

    // 复刻自学信网原始逻辑
    function customPrintReport() {
        // 获取当前修改后的 DOM (包含内联样式)
        const resultTable = document.getElementById("resultTable");

        if (!resultTable) {
            alert("错误：未找到报告内容区域 (ID: resultTable)，无法打印。");
            return;
        }

        // 构建新页面的 HTML 字符串
        // 引用官方 CSS 确保背景纹理等样式正确 [cite: 75]
        let str = '<!DOCTYPE html><html><head>';
        str += '<meta http-equiv="Content-Type" content="text/html; charset=utf-8" />';
        str += '<title>' + document.title + '</title>';
        str += '<link rel="shortcut icon" href="https://t1.chei.com.cn/chsi/favicon.ico" type="image/x-icon" />';
        // 引用学信网标准报告样式
        str += '<link href="https://t1.chei.com.cn/chsi/css/report/zxyz_bg.css" rel="stylesheet">';
        str += '<link href="https://t4.chei.com.cn/chsi/css/report/dy_report.css" rel="stylesheet" />';
        str += '</head>';
        // body 加载完成后自动触发 window.print() [cite: 75]
        str += '<body onload="window.print()">' + resultTable.innerHTML + '</body></html>';

        // 打开新窗口并写入内容 [cite: 76]
        const w = window.open("", "_blank");
        if (w) {
            w.document.write(str);
            w.document.close(); // 关闭流，确保渲染
        } else {
            alert("打印窗口被拦截，请允许弹出窗口。");
        }
    }

    // =========================================================
    // 4. 编辑模态框逻辑
    // =========================================================

    function createModal(dataList) {
        const oldModal = document.getElementById('chsi-trans-modal');
        if (oldModal) oldModal.remove();

        const overlay = document.createElement('div');
        overlay.id = 'chsi-trans-modal';
        overlay.style.cssText = `
            position: fixed; top: 0; left: 0; width: 100%; height: 100%;
            background: rgba(0,0,0,0.5); z-index: 10000;
            display: flex; justify-content: center; align-items: center;
        `;

        const content = document.createElement('div');
        content.style.cssText = `
            background: white; width: 700px; max-height: 85vh;
            border-radius: 8px; padding: 20px; overflow-y: auto;
            display: flex; flex-direction: column; box-shadow: 0 10px 25px rgba(0,0,0,0.2);
        `;

        const header = document.createElement('h3');
        header.innerText = "编辑报告内容 (左侧为属性名，右侧为属性值)";
        header.style.cssText = "margin-bottom: 15px; border-bottom: 1px solid #eee; padding-bottom: 10px; font-size: 16px;";
        content.appendChild(header);

        const formContainer = document.createElement('div');
        dataList.forEach((item, index) => {
            const row = document.createElement('div');
            row.style.cssText = "display: flex; align-items: center; margin-bottom: 10px;";

            // Label 输入框
            const labelInput = document.createElement('input');
            labelInput.type = "text";
            labelInput.id = `trans-label-${index}`;
            labelInput.value = STATIC_LABELS[item.cnLabel] || item.cnLabel;
            labelInput.style.cssText = "width: 30%; padding: 6px; border: 1px solid #ccc; border-radius: 4px; margin-right: 10px; text-align: right; background: #f9f9f9;";

            const sep = document.createElement('span');
            sep.innerText = ":";
            sep.style.marginRight = "10px";
            sep.style.fontWeight = "bold";

            // Value 输入框
            const valInput = document.createElement('input');
            valInput.type = "text";
            valInput.id = `trans-val-${index}`;
            valInput.value = AUTO_TRANSLATE_VALUES[item.cnValue] || item.cnValue;
            if (item.cnValue.match(/\d{4}年\d{2}月\d{2}日/)) {
                try {
                    const dateStr = item.cnValue.replace(/年|月/g, '/').replace(/日/g, '');
                    const dateObj = new Date(dateStr);
                    if(!isNaN(dateObj)) valInput.value = dateObj.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: '2-digit' });
                } catch(e) {}
            }
            valInput.style.cssText = "flex: 1; padding: 6px; border: 1px solid #ccc; border-radius: 4px;";

            row.appendChild(labelInput);
            row.appendChild(sep);
            row.appendChild(valInput);
            formContainer.appendChild(row);
        });
        content.appendChild(formContainer);

        const btnGroup = document.createElement('div');
        btnGroup.style.marginTop = "20px";
        btnGroup.style.textAlign = "right";

        const cancelBtn = document.createElement('button');
        cancelBtn.innerText = "取消";
        cancelBtn.style.cssText = "margin-right: 10px; padding: 8px 15px; border: 1px solid #ddd; background: #fff; cursor: pointer; border-radius: 4px;";
        cancelBtn.onclick = () => overlay.remove();

        const applyBtn = document.createElement('button');
        applyBtn.innerText = "应用并生成";
        applyBtn.style.cssText = "padding: 8px 15px; background: #28a745; color: white; border: none; cursor: pointer; border-radius: 4px;";

        applyBtn.onclick = () => {
            const resultData = [];
            dataList.forEach((item, index) => {
                resultData.push({
                    originalKey: item.cnLabel,
                    finalLabel: document.getElementById(`trans-label-${index}`).value,
                    finalValue: document.getElementById(`trans-val-${index}`).value
                });
            });
            executeTransformation(resultData);
            overlay.remove();
        };

        btnGroup.appendChild(cancelBtn);
        btnGroup.appendChild(applyBtn);
        content.appendChild(btnGroup);
        overlay.appendChild(content);
        document.body.appendChild(overlay);
    }

    // =========================================================
    // 5. 页面提取与替换逻辑
    // =========================================================

    function extractPageData() {
        const list = [];
        const items = document.querySelectorAll('.report-info-item, .report-info-item-my');
        items.forEach(item => {
            const labelNode = item.querySelector('.label');
            const valueNode = item.querySelector('.value');
            if (labelNode && valueNode) {
                let key = labelNode.innerText.replace(/：|\s/g, '');
                let val = valueNode.innerText.trim();
                list.push({ cnLabel: key, cnValue: val });
            }
        });
        return list;
    }

    function openModal() {
        const data = extractPageData();
        if (data.length === 0) {
            alert("未检测到报告内容！");
            return;
        }
        createModal(data);
    }

    function executeTransformation(userConfigList) {
        const container = document.querySelector('.xj-zxyz-res') || document.querySelector('.zxyz-res');
        if (!container) return;

        // 1. 修改标题
        const title = container.querySelector('h4');
        if (title) {
            title.innerText = REPORT_TITLE;
            title.style.fontSize = STYLE_CONFIG.titleSize;
        }

        // 2. 修改“更新日期”
        const updateTime = container.querySelector('.update-time');
        if (updateTime) updateTime.innerText = updateTime.innerText.replace('更新日期：', 'Updated Date: ');

        // 3. 遍历行修改
        const items = container.querySelectorAll('.report-info-item');
        items.forEach(item => {
            item.style.display = 'flex';
            item.style.alignItems = 'baseline';
            item.style.width = '100%';
            item.style.justifyContent = 'flex-start';

            const labelNode = item.querySelector('.label');
            const valueNode = item.querySelector('.value');

            if (labelNode && valueNode) {
                let cnKey = labelNode.innerText.replace(/：|\s/g, '');
                const config = userConfigList.find(u => u.originalKey === cnKey);

                // Label 样式
                labelNode.style.width = STYLE_CONFIG.labelWidth;
                labelNode.style.textAlign = 'left';
                labelNode.style.whiteSpace = 'nowrap';
                labelNode.style.marginRight = '5px';
                labelNode.style.flexShrink = '0';

                if (config && config.finalLabel) {
                    labelNode.innerText = config.finalLabel;
                    const lowerLabel = config.finalLabel.toLowerCase();
                    if (lowerLabel.includes("graduation date") || lowerLabel.includes("length of schooling")) {
                        labelNode.style.letterSpacing = "-0.5px";
                        labelNode.style.fontSize = "13px";
                    }
                }

                // Value 样式
                valueNode.style.textAlign = 'left';
                valueNode.style.flexGrow = '1';
                valueNode.style.whiteSpace = 'nowrap';

                if (config && config.finalValue) {
                    valueNode.innerText = config.finalValue;
                }
            }
        });

        // 4. 重写验证区
        const rightCodeBlock = container.querySelector('.zxyz-res-code .right');
        if (rightCodeBlock) {
            const codeSpan = rightCodeBlock.querySelector('.yzm');
            const vCode = codeSpan ? codeSpan.innerText.trim() : "";
            rightCodeBlock.innerHTML = `
                <div class="r_top">
                    <span class="text">Online Verification Code</span>
                    <span class="yzm">${vCode}</span>
                </div>
                <span class="xh">①</span>Verification URL: https://www.chsi.com.cn/xlcx/bgcx.jsp<br>
                <span class="xh">②</span>Scan the QR Code with CHSI App to verify
            `;
            rightCodeBlock.style.textAlign = "left";
        }

        // 5. Notes
        const tipTitle = container.querySelector('.zxyz-res-tip-title');
        const tipContent = container.querySelector('.zxyz-res-tip-content');
        if (tipTitle) tipTitle.innerText = "Notes:";
        if (tipContent) {
            tipContent.innerHTML = BOTTOM_NOTES;
            tipContent.style.textAlign = "left";
        }

        const langSwitch = document.querySelector('.chooseLan');
        if (langSwitch) langSwitch.style.display = 'none';

        alert("英文报告生成完毕！点击浮窗的【打印当前报告】按钮即可打印。");
    }

    // =========================================================
    // 6. 初始化
    // =========================================================
    window.onload = function() {
        createFloatingUI(); // 改名为创建双按钮UI
    };

})();