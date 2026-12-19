(function () {
    'use strict';

    const config = window.INVENTORY_CONFIG;
    const authView = document.getElementById('auth-view');
    const appView = document.getElementById('app-view');
    const authMessage = document.getElementById('auth-message');
    const loginForm = document.getElementById('login-form');
    const recoveryForm = document.getElementById('recovery-form');
    const loginButton = document.getElementById('login-button');
    const pageContent = document.getElementById('page-content');
    const appMessage = document.getElementById('app-message');
    const pageNames = {
        dashboard: 'ภาพรวมคลังสินค้า',
        products: 'สินค้า',
        categories: 'หมวดหมู่สินค้า',
        movements: 'การเคลื่อนไหว Stock',
        restocks: 'คำขอสั่งของเข้า',
        trash: 'ถังขยะ',
        users: 'ผู้ใช้งาน'
    };
    const state = {
        client: null, profile: null, products: [], categories: [], currentPage: 'dashboard',
        dialogSubmit: null, dialogItems: null
    };

    function node(tag, className, text) {
        const element = document.createElement(tag);
        if (className) element.className = className;
        if (text !== undefined && text !== null) element.textContent = String(text);
        return element;
    }

    function setMessage(element, message, kind) {
        element.textContent = message;
        element.dataset.kind = kind || 'info';
        element.hidden = false;
    }

    function clearMessage(element) {
        element.textContent = '';
        element.hidden = true;
        delete element.dataset.kind;
    }

    function showAuth() {
        authView.hidden = false;
        appView.hidden = true;
    }

    function showApp() {
        authView.hidden = true;
        appView.hidden = false;
        document.getElementById('user-name').textContent = state.profile.full_name || state.profile.username || 'ผู้ใช้งาน';
        document.getElementById('user-role').textContent = String(state.profile.role).toUpperCase();
        document.getElementById('user-initial').textContent =
            (state.profile.full_name || state.profile.username || 'U').trim().charAt(0).toUpperCase();
        document.querySelectorAll('[data-admin-only]').forEach((item) => {
            item.hidden = String(state.profile.role).toLowerCase() !== 'admin';
        });
    }

    async function getProfile() {
        const { data, error } = await state.client.rpc('inventory_current_profile');
        if (error) throw new Error('ยืนยันตัวตนแล้ว แต่บัญชียังไม่ได้ผูกกับผู้ใช้ในระบบ');
        if (!data || !['admin', 'user'].includes(String(data.role).toLowerCase())) {
            throw new Error('บัญชีนี้ยังไม่ได้รับการผูกกับผู้ใช้ในระบบ');
        }
        return data;
    }

    function formatNumber(value) {
        return Number(value || 0).toLocaleString('th-TH');
    }

    function isLowStock(product) {
        return Number(product.minimum_stock) > 0
            && Number(product.quantity) <= Number(product.minimum_stock);
    }

    function formatDate(value) {
        if (!value) return '-';
        const date = new Date(value);
        return Number.isNaN(date.getTime()) ? '-' : new Intl.DateTimeFormat('th-TH', {
            dateStyle: 'medium', timeStyle: 'short'
        }).format(date);
    }

    function showLoading(title) {
        const heading = node('div', 'page-heading');
        heading.append(node('h1', '', title));
        pageContent.replaceChildren(heading, node('div', 'card loading', 'กำลังโหลดข้อมูลจาก Supabase...'));
    }

    function showPageError(error) {
        pageContent.replaceChildren();
        const panel = node('div', 'error-panel');
        panel.append(node('strong', '', 'โหลดข้อมูลไม่สำเร็จ'));
        panel.append(node('span', '', error && error.message
            ? error.message
            : 'ตรวจสอบการเชื่อมต่อและสิทธิ์ Supabase แล้วลองใหม่'));
        pageContent.append(panel);
    }

    function makeTable(headers, rows, emptyText) {
        const card = node('section', 'card');
        const tableWrap = node('div', 'table-wrap');
        const table = node('table');
        const thead = node('thead');
        const headRow = node('tr');
        headers.forEach((header) => headRow.append(node('th', '', header)));
        thead.append(headRow);
        table.append(thead);

        const tbody = node('tbody');
        rows.forEach((row) => {
            const tr = node('tr');
            row.forEach((cell) => {
                const td = node('td');
                if (cell instanceof HTMLElement) td.append(cell);
                else td.textContent = cell === null || cell === undefined || cell === '' ? '-' : String(cell);
                tr.append(td);
            });
            tbody.append(tr);
        });
        table.append(tbody);
        tableWrap.append(table);
        card.append(tableWrap);
        if (!rows.length) card.append(node('div', 'empty-state', emptyText || 'ไม่มีข้อมูล'));
        return card;
    }

    function pageHeader(title, description) {
        const heading = node('div', 'page-heading');
        const copy = node('div');
        copy.append(node('h1', '', title));
        copy.append(node('p', '', description));
        heading.append(copy);
        return heading;
    }

    function actionButton(label, kind, handler) {
        const button = node('button', `button button-small ${kind || 'button-outline'}`, label);
        button.type = 'button';
        button.addEventListener('click', handler);
        return button;
    }

    function openActionDialog(title, fields, onSubmit, submitLabel) {
        const dialog = document.getElementById('action-dialog');
        const form = document.getElementById('action-form');
        const container = document.getElementById('dialog-fields');
        container.replaceChildren();
        clearMessage(document.getElementById('dialog-error'));
        document.getElementById('dialog-title').textContent = title;
        document.getElementById('dialog-submit').textContent = submitLabel || 'บันทึก';
        state.dialogSubmit = onSubmit;
        state.dialogItems = null;

        fields.forEach((field) => {
            const wrapper = node('label', `dialog-field${field.full ? ' full' : ''}`);
            wrapper.append(node('span', '', field.label));
            if (field.type === 'items') {
                const list = node('div', 'dialog-items');
                state.dialogItems = list;
                const addRow = (item) => {
                    const row = node('div', 'dialog-item-row');
                    const productSelect = node('select');
                    productSelect.required = true;
                    productSelect.setAttribute('aria-label', 'เลือกสินค้า');
                    productSelect.append(new Option('เลือกสินค้า', ''));
                    state.products.filter((product) => !product.deleted_at).forEach((product) => {
                        productSelect.append(new Option(
                            `${product.product_code || ''} · ${product.product_name || ''} (คงเหลือ ${product.quantity})`,
                            String(product.product_id)
                        ));
                    });
                    if (item) productSelect.value = String(item.product_id);
                    const quantity = node('input');
                    quantity.type = 'number';
                    quantity.min = '1';
                    quantity.step = '1';
                    quantity.required = true;
                    quantity.value = item ? String(item.quantity) : '1';
                    quantity.setAttribute('aria-label', 'จำนวน');
                    const remove = actionButton('ลบ', 'button-danger', () => {
                        if (list.children.length > 1) row.remove();
                    });
                    row.append(productSelect, quantity, remove);
                    list.append(row);
                };
                (field.value && field.value.length ? field.value : [null]).forEach(addRow);
                const addButton = actionButton('เพิ่มสินค้า', '', () => addRow(null));
                wrapper.append(list, addButton);
            } else {
                let input;
                if (field.type === 'textarea') {
                    input = node('textarea');
                } else if (field.type === 'select') {
                    input = node('select');
                    field.options.forEach((option) => input.append(
                        new Option(option.label, option.value, false, String(option.value) === String(field.value))
                    ));
                } else {
                    input = node('input');
                    input.type = field.type || 'text';
                }
                input.name = field.name;
                input.id = `dialog-${field.name}`;
                input.required = Boolean(field.required);
                if (field.type !== 'file' && field.type !== 'select' && field.value !== undefined) {
                    input.value = String(field.value);
                }
                if (field.min !== undefined) input.min = String(field.min);
                if (field.max !== undefined) input.max = String(field.max);
                if (field.minLength !== undefined) input.minLength = Number(field.minLength);
                if (field.step !== undefined) input.step = String(field.step);
                if (field.placeholder) input.placeholder = field.placeholder;
                if (field.accept) input.accept = field.accept;
                if (field.autocomplete) input.autocomplete = field.autocomplete;
                wrapper.append(input);
                if (field.hint) wrapper.append(node('small', 'dialog-hint', field.hint));
            }
            container.append(wrapper);
        });
        if (!dialog.open) dialog.showModal();
    }

    function readDialogValues() {
        const form = document.getElementById('action-form');
        const values = Object.fromEntries(new FormData(form).entries());
        if (state.dialogItems) {
            values.items = Array.from(state.dialogItems.children).map((row) => ({
                product_id: Number(row.querySelector('select').value),
                quantity: Number(row.querySelector('input').value)
            }));
        }
        return values;
    }

    function closeActionDialog() {
        document.getElementById('action-dialog').close();
        state.dialogSubmit = null;
    }

    async function runRpc(name, args) {
        const { data, error } = await state.client.rpc(name, args);
        if (error) throw new Error(error.message || `ทำรายการ ${name} ไม่สำเร็จ`);
        return data;
    }

    async function finishAction(message) {
        closeActionDialog();
        try {
            await loadInitialData();
            const refreshed = await loadPage(state.currentPage);
            if (!refreshed) throw new Error('ข้อมูลเปลี่ยนแล้ว แต่โหลดรายการล่าสุดไม่สำเร็จ');
            setMessage(appMessage, message, 'success');
        } catch (error) {
            setMessage(appMessage, `${message} แต่รีเฟรชข้อมูลไม่สำเร็จ: ${error.message}`, 'error');
        }
    }

    function productImageUrl(path) {
        if (!path) return '';
        if (/^https?:\/\//i.test(String(path))) return String(path);
        const storagePath = String(path).includes('/') ? String(path) : `products/${path}`;
        return state.client.storage.from('inventory-assets').getPublicUrl(storagePath).data.publicUrl;
    }

    async function uploadFile(bucket, folder, file, maxSize) {
        if (!file || !file.size) return null;
        if (!file.type || file.size > maxSize) {
            throw new Error(`ไฟล์ต้องไม่เกิน ${formatNumber(maxSize / 1024 / 1024)} MB`);
        }
        const extension = file.name.includes('.') ? file.name.split('.').pop().toLowerCase() : '';
        const allowedTypes = bucket === 'inventory-assets'
            ? { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif' }
            : { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
        if (!allowedTypes[extension] || allowedTypes[extension] !== file.type) {
            throw new Error('ชนิดไฟล์ไม่ตรงกับนามสกุล หรือไม่รองรับ');
        }
        const path = `${folder}/${crypto.randomUUID()}.${extension}`;
        const { error } = await state.client.storage.from(bucket).upload(path, file, {
            upsert: false,
            contentType: file.type
        });
        if (error) throw new Error(error.message || 'อัปโหลดไฟล์ไม่สำเร็จ');
        return path;
    }

    async function removeUploadedFile(bucket, path) {
        const { error } = await state.client.storage.from(bucket).remove([path]);
        if (error) throw new Error(`ไฟล์ ${path} ที่อัปโหลดไว้ยังลบไม่สำเร็จ: ${error.message}`);
    }

    function renderDashboard() {
        const activeProducts = state.products.filter((item) => !item.deleted_at);
        const lowProducts = activeProducts.filter(isLowStock);
        const stats = [
            ['bx-package', 'สินค้าทั้งหมด', activeProducts.length, 'รายการสินค้าในระบบ', ''],
            ['bx-error-circle', 'Stock ต่ำ', lowProducts.length, 'รายการที่ควรตรวจสอบ', 'low'],
            ['bx-box', 'จำนวนสินค้าในคลัง', activeProducts.reduce((total, item) => total + Number(item.quantity || 0), 0), 'จำนวนรวมทุกสินค้า', ''],
            ['bx-category', 'หมวดหมู่สินค้า', state.categories.filter((item) => !item.deleted_at).length, 'หมวดหมู่ที่ใช้งาน', '']
        ];
        const grid = node('div', 'stats-grid');
        stats.forEach(([icon, label, value, note, variant]) => {
            const card = node('article', `stat-card ${variant}`);
            const top = node('div', 'stat-top');
            top.append(node('span', '', label));
            const iconBox = node('span', 'stat-icon');
            iconBox.append(node('i', `bx ${icon}`));
            top.append(iconBox);
            card.append(top, node('strong', 'stat-value', formatNumber(value)), node('span', 'stat-note', note));
            grid.append(card);
        });
        const lowRows = lowProducts.slice(0, 10).map((product) => {
            const category = state.categories.find((item) => String(item.category_id) === String(product.category_id));
            const stock = node('span', `stock-pill ${isLowStock(product) ? 'low' : ''}`,
                `${formatNumber(product.quantity)} ${product.unit || ''}`.trim());
            return [
                node('span', 'product-name', product.product_code || '-'),
                node('span', 'product-name', product.product_name || '-'),
                category ? category.category_name : '-',
                stock,
                formatNumber(product.minimum_stock)
            ];
        });
        pageContent.replaceChildren(
            pageHeader('ภาพรวมคลังสินค้า', 'ภาพรวมรายการสินค้าและระดับสต็อกจาก Supabase'),
            grid,
            makeTable(['รหัสสินค้า', 'ชื่อสินค้า', 'หมวดหมู่', 'คงเหลือ', 'ขั้นต่ำ'], lowRows, 'ไม่มีสินค้าที่ต่ำกว่าระดับ Stock ขั้นต่ำ')
        );
    }

    function openProductForm(product) {
        const editing = Boolean(product);
        if (!state.categories.length) {
            setMessage(appMessage, 'ต้องสร้างหมวดหมู่ก่อนจึงจะเพิ่มสินค้าได้', 'error');
            return;
        }
        const fields = [
            { name: 'product_code', label: 'รหัสสินค้า', required: true, value: product && product.product_code },
            { name: 'reference_code', label: 'รหัสอ้างอิง', value: product && product.reference_code },
            { name: 'product_name', label: 'ชื่อสินค้า', required: true, value: product && product.product_name },
            { name: 'product_name_en', label: 'ชื่อภาษาอังกฤษ', value: product && product.product_name_en },
            { name: 'category_id', label: 'หมวดหมู่', type: 'select', required: true, value: product && product.category_id,
                options: state.categories.map((category) => ({ value: category.category_id, label: category.category_name })) },
            { name: 'model', label: 'รุ่น', value: product && product.model },
            { name: 'size', label: 'ขนาด', required: true, value: product && product.size },
            { name: 'packaging', label: 'บรรจุภัณฑ์', value: product && product.packaging }
        ];
        if (!editing) {
            fields.push({
                name: 'quantity', label: 'จำนวนเริ่มต้น', type: 'number', min: 0, step: 1, required: true, value: 0,
                hint: 'ระบบจะบันทึกจำนวนตั้งต้นเป็นรายการรับเข้า Stock'
            });
        }
        fields.push(
            { name: 'unit', label: 'หน่วยนับ', required: true, value: product && product.unit },
            { name: 'minimum_stock', label: 'Stock ขั้นต่ำ', type: 'number', min: 0, step: 1, required: true, value: product ? product.minimum_stock : 0 },
            { name: 'image_file', label: 'รูปสินค้า', type: 'file', accept: 'image/jpeg,image/png,image/webp,image/gif',
                hint: product && (product.image || product.product_image)
                    ? `รูปปัจจุบัน: ${product.image || product.product_image}` : 'รองรับ JPG, PNG, WEBP, GIF ไม่เกิน 5 MB' },
            { name: 'description', label: 'รายละเอียด', type: 'textarea', full: true, value: product && product.description }
        );
        openActionDialog(editing ? 'แก้ไขสินค้า' : 'เพิ่มสินค้า', fields, async (values) => {
            let uploadedPath = null;
            try {
                if (values.image_file && values.image_file.size) {
                    if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(values.image_file.type)) {
                        throw new Error('รูปภาพต้องเป็น JPG, PNG, WEBP หรือ GIF');
                    }
                    uploadedPath = await uploadFile('inventory-assets', 'products', values.image_file, 5 * 1024 * 1024);
                }
                await runRpc('inventory_save_product', {
                    p_product_id: editing ? product.product_id : null,
                    p_reference_code: values.reference_code || null,
                    p_product_code: values.product_code,
                    p_product_name: values.product_name,
                    p_product_name_en: values.product_name_en || null,
                    p_model: values.model || null,
                    p_size: values.size,
                    p_packaging: values.packaging || null,
                    p_image: uploadedPath || (product && (product.image || product.product_image)) || null,
                    p_category_id: Number(values.category_id),
                    p_quantity: editing ? Number(product.quantity) : Number(values.quantity),
                    p_unit: values.unit,
                    p_minimum_stock: Number(values.minimum_stock),
                    p_description: values.description || null
                });
            } catch (error) {
                if (uploadedPath) {
                    try {
                        await removeUploadedFile('inventory-assets', uploadedPath);
                    } catch (cleanupError) {
                        throw new Error(`${error.message}; ${cleanupError.message}`);
                    }
                }
                throw error;
            }
            await finishAction(editing ? 'แก้ไขสินค้าเรียบร้อยแล้ว' : 'เพิ่มสินค้าเรียบร้อยแล้ว');
        });
    }

    async function deleteProduct(product) {
        if (!window.confirm(`ย้าย “${product.product_name}” ไปถังขยะหรือไม่?`)) return;
        try {
            await runRpc('inventory_soft_delete_product', { p_product_id: product.product_id });
            await loadInitialData();
            await loadPage(state.currentPage);
            setMessage(appMessage, 'ย้ายสินค้าไปถังขยะแล้ว', 'success');
        } catch (error) {
            setMessage(appMessage, error.message || 'ลบสินค้าไม่สำเร็จ', 'error');
        }
    }

    function renderProducts(filter, preserveSearchFocus) {
        const query = String(filter || '').trim().toLocaleLowerCase('th-TH');
        const records = state.products.filter((product) => {
            if (product.deleted_at) return false;
            const text = `${product.product_code || ''} ${product.product_name || ''}`.toLocaleLowerCase('th-TH');
            return !query || text.includes(query);
        });
        const rows = records.map((product) => {
            const category = state.categories.find((item) => String(item.category_id) === String(product.category_id));
            const stock = node('span', `stock-pill ${isLowStock(product) ? 'low' : ''}`,
                `${formatNumber(product.quantity)} ${product.unit || ''}`.trim());
            const imagePath = product.image || product.product_image;
            const image = imagePath ? node('img', 'image-thumb') : node('span', 'image-thumb');
            if (imagePath) {
                image.src = productImageUrl(imagePath);
                image.alt = '';
                image.loading = 'lazy';
            }
            const actions = node('div', 'row-actions');
            actions.append(
                actionButton('ขอสั่งซื้อ', '', () => openRestockRequest(product)),
                actionButton('แก้ไข', '', () => openProductForm(product)),
                actionButton('ลบ', 'button-danger', () => deleteProduct(product))
            );
            return [
                image,
                node('span', 'product-name', product.product_code || '-'),
                node('span', 'product-name', product.product_name || '-'),
                category ? category.category_name : '-',
                stock,
                product.unit || '-',
                formatNumber(product.minimum_stock),
                actions
            ];
        });
        const card = makeTable(['รูป', 'รหัสสินค้า', 'ชื่อสินค้า', 'หมวดหมู่', 'คงเหลือ', 'หน่วย', 'Stock ขั้นต่ำ', 'จัดการ'], rows, 'ไม่พบรายการสินค้า');
        const toolbar = node('div', 'toolbar');
        const search = node('input', 'search-input');
        search.type = 'search';
        search.placeholder = 'ค้นหารหัสหรือชื่อสินค้า';
        search.value = filter || '';
        search.setAttribute('aria-label', 'ค้นหาสินค้า');
        search.addEventListener('input', () => renderProducts(search.value, true));
        toolbar.append(search);
        const heading = node('div', 'card-heading');
        heading.append(node('h2', '', `รายการสินค้า (${formatNumber(records.length)})`), toolbar);
        card.insertBefore(heading, card.firstChild);
        const pageTitle = pageHeader('สินค้า', 'จัดการรายการสินค้าและตรวจสอบระดับ Stock');
        const addButton = actionButton('เพิ่มสินค้า', 'button-primary', () => openProductForm(null));
        pageTitle.append(addButton);
        pageContent.replaceChildren(
            pageTitle,
            card
        );
        const currentSearch = pageContent.querySelector('.search-input');
        if (preserveSearchFocus) {
            currentSearch.focus();
            currentSearch.setSelectionRange(query.length, query.length);
        }
    }

    function openCategoryForm(category) {
        const editing = Boolean(category);
        openActionDialog(editing ? 'แก้ไขหมวดหมู่' : 'เพิ่มหมวดหมู่', [
            { name: 'category_name', label: 'ชื่อหมวดหมู่', required: true, value: category && category.category_name },
            { name: 'description', label: 'รายละเอียด', type: 'textarea', full: true, value: category && category.description }
        ], async (values) => {
            await runRpc('inventory_save_category', {
                p_category_id: editing ? category.category_id : null,
                p_category_name: values.category_name,
                p_description: values.description || null
            });
            await finishAction(editing ? 'แก้ไขหมวดหมู่เรียบร้อยแล้ว' : 'เพิ่มหมวดหมู่เรียบร้อยแล้ว');
        });
    }

    async function deleteCategory(category) {
        if (!window.confirm(`ย้ายหมวดหมู่ “${category.category_name}” ไปถังขยะหรือไม่?`)) return;
        try {
            await runRpc('inventory_soft_delete_category', { p_category_id: category.category_id });
            await loadInitialData();
            await loadPage(state.currentPage);
            setMessage(appMessage, 'ย้ายหมวดหมู่ไปถังขยะแล้ว', 'success');
        } catch (error) {
            setMessage(appMessage, error.message || 'ลบหมวดหมู่ไม่สำเร็จ', 'error');
        }
    }

    function renderCategories() {
        const active = state.categories.filter((item) => !item.deleted_at);
        const rows = active.map((category) => [
            formatNumber(category.category_id),
            node('span', 'product-name', category.category_name),
            category.description || '-',
            formatNumber(state.products.filter((product) => !product.deleted_at
                && String(product.category_id) === String(category.category_id)).length),
            (() => {
                const actions = node('div', 'row-actions');
                actions.append(
                    actionButton('แก้ไข', '', () => openCategoryForm(category)),
                    actionButton('ลบ', 'button-danger', () => deleteCategory(category))
                );
                return actions;
            })()
        ]);
        const heading = pageHeader('หมวดหมู่สินค้า', `${formatNumber(active.length)} หมวดหมู่`);
        heading.append(actionButton('เพิ่มหมวดหมู่', 'button-primary', () => openCategoryForm(null)));
        pageContent.replaceChildren(
            heading,
            makeTable(['รหัส', 'ชื่อหมวดหมู่', 'รายละเอียด', 'จำนวนสินค้า', 'จัดการ'], rows, 'ไม่มีหมวดหมู่สินค้า')
        );
    }

    function defaultDateTimeLocal() {
        const now = new Date();
        now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
        return now.toISOString().slice(0, 16);
    }

    function openStockDocumentDialog() {
        if (!state.products.length) {
            setMessage(appMessage, 'ไม่มีสินค้าในระบบให้ทำรายการ', 'error');
            return;
        }
        openActionDialog('ทำรายการรับเข้า / เบิกออก', [
            { name: 'document_type', label: 'ประเภทเอกสาร', type: 'select', required: true,
                options: [{ value: 'IN', label: 'รับสินค้าเข้า' }, { value: 'OUT', label: 'เบิกสินค้าออก' }] },
            { name: 'document_no', label: 'เลขที่เอกสาร', hint: 'เว้นว่างเพื่อสร้างเลขที่อัตโนมัติ' },
            { name: 'document_date', label: 'วันที่ทำรายการ', type: 'datetime-local', required: true, value: defaultDateTimeLocal() },
            { name: 'notes', label: 'หมายเหตุ', type: 'textarea', full: true },
            { name: 'document_file', label: 'ไฟล์แนบ', type: 'file', accept: '.pdf,image/jpeg,image/png,image/webp',
                hint: 'รองรับ PDF หรือรูปภาพ ไม่เกิน 10 MB' },
            { name: 'items', label: 'รายการสินค้า', type: 'items', full: true }
        ], async (values) => {
            let uploadedPath = null;
            try {
                if (values.document_file && values.document_file.size) {
                    if (!['application/pdf', 'image/jpeg', 'image/png', 'image/webp'].includes(values.document_file.type)) {
                        throw new Error('ไฟล์แนบต้องเป็น PDF, JPG, PNG หรือ WEBP');
                    }
                    uploadedPath = await uploadFile('inventory-documents', `documents/${state.profile.user_id}`,
                        values.document_file, 10 * 1024 * 1024);
                }
                await runRpc('inventory_create_stock_document', {
                    p_document_no: values.document_no || null,
                    p_document_type: values.document_type,
                    p_document_date: values.document_date ? new Date(values.document_date).toISOString() : null,
                    p_notes: values.notes || null,
                    p_document_file: uploadedPath,
                    p_items: values.items
                });
            } catch (error) {
                if (uploadedPath) {
                    try {
                        await removeUploadedFile('inventory-documents', uploadedPath);
                    } catch (cleanupError) {
                        throw new Error(`${error.message}; ${cleanupError.message}`);
                    }
                }
                throw error;
            }
            await finishAction('บันทึกเอกสารและปรับยอด Stock เรียบร้อยแล้ว');
        });
    }

    async function fetchMovements() {
        const [movementResult, documentResult] = await Promise.all([
            state.client.from('stock_movements')
                .select('movement_id,document_id,product_id,movement_type,quantity,reference_no,movement_date,notes,deleted_at')
                .is('deleted_at', null).order('movement_date', { ascending: false }).limit(300),
            state.client.from('stock_documents')
                .select('document_id,document_no,document_type,document_date,document_file,notes,deleted_at')
                .is('deleted_at', null)
        ]);
        if (movementResult.error) throw movementResult.error;
        if (documentResult.error) throw documentResult.error;
        const docs = new Map(documentResult.data.map((item) => [String(item.document_id), item]));
        const movementsByDocument = new Map();
        movementResult.data.forEach((movement) => {
            const key = String(movement.document_id || `movement-${movement.movement_id}`);
            if (!movementsByDocument.has(key)) movementsByDocument.set(key, []);
            movementsByDocument.get(key).push(movement);
        });
        const rows = Array.from(movementsByDocument.entries()).map(([key, movements]) => {
            const document = docs.get(key);
            const first = movements[0];
            const type = document ? String(document.document_type).toUpperCase() : String(first.movement_type).toUpperCase();
            const lineSummary = movements.slice(0, 3).map((movement) => {
                const product = state.products.find((item) => String(item.product_id) === String(movement.product_id));
                return `${product ? product.product_name : `สินค้า #${movement.product_id}`} × ${formatNumber(movement.quantity)}`;
            }).join(', ');
            const fileButton = document && document.document_file
                ? actionButton('ไฟล์แนบ', '', async () => {
                    const { data, error } = await state.client.storage.from('inventory-documents')
                        .createSignedUrl(document.document_file, 60);
                    if (error) {
                        setMessage(appMessage, error.message || 'เปิดไฟล์แนบไม่สำเร็จ', 'error');
                        return;
                    }
                    window.open(data.signedUrl, '_blank', 'noopener');
                })
                : '-';
            const actions = node('div', 'row-actions');
            if (String(state.profile.role).toLowerCase() === 'admin' && document) {
                actions.append(actionButton('ย้ายไปถังขยะ', 'button-danger', async () => {
                    if (!window.confirm(`ย้ายเอกสาร ${document.document_no || ''} ไปถังขยะและย้อนยอด Stock หรือไม่?`)) return;
                    try {
                        await runRpc('inventory_review_stock_document', {
                            p_document_id: document.document_id,
                            p_action: 'trash'
                        });
                        await loadInitialData();
                        await loadPage(state.currentPage);
                        setMessage(appMessage, 'ย้ายเอกสารไปถังขยะและปรับยอด Stock แล้ว', 'success');
                    } catch (error) {
                        setMessage(appMessage, error.message || 'จัดการเอกสารไม่สำเร็จ', 'error');
                    }
                }));
            }
            return [
                formatDate(document ? document.document_date : first.movement_date),
                type === 'IN' ? 'รับเข้า' : 'เบิกออก',
                document ? document.document_no : (first.reference_no || '-'),
                lineSummary + (movements.length > 3 ? ` และอีก ${movements.length - 3} รายการ` : ''),
                document ? document.notes || first.notes || '-' : first.notes || '-',
                fileButton,
                actions
            ];
        });
        const heading = pageHeader('การเคลื่อนไหว Stock', 'รับสินค้าเข้า เบิกสินค้าออก และติดตามเอกสาร Stock');
        heading.append(actionButton('ทำรายการ Stock', 'button-primary', openStockDocumentDialog));
        pageContent.replaceChildren(
            heading,
            makeTable(['วันที่', 'ประเภท', 'เลขที่เอกสาร', 'รายการสินค้า', 'หมายเหตุ', 'ไฟล์แนบ', 'จัดการ'], rows, 'ไม่มีประวัติ Stock')
        );
    }

    async function fetchRestocks() {
        const { data, error } = await state.client.from('restock_requests')
            .select('request_id,request_no,product_id,requested_qty,current_stock_at_request,status,requested_at,received_at,requested_by,note,order_note,deleted_at')
            .is('deleted_at', null).order('requested_at', { ascending: false }).limit(500);
        if (error) throw error;
        const statusNames = { pending: 'รออนุมัติ', approved: 'อนุมัติแล้ว', completed: 'สั่งซื้อแล้ว', received: 'รับเข้าคลังแล้ว', rejected: 'ไม่อนุมัติ' };
        const rows = data.map((request) => {
            const product = state.products.find((item) => String(item.product_id) === String(request.product_id));
            const status = request.received_at ? 'received' : String(request.status || 'pending').toLowerCase();
            const badge = node('span', `status-pill ${status}`, statusNames[status] || status);
            const actions = node('div', 'row-actions');
            if (status === 'pending' && String(state.profile.role).toLowerCase() === 'admin') {
                actions.append(
                    actionButton('อนุมัติ', 'button-success', () => reviewRestock(request, 'approve')),
                    actionButton('ไม่อนุมัติ', 'button-danger', () => reviewRestock(request, 'reject'))
                );
            } else if (status === 'approved') {
                actions.append(actionButton('บันทึกสั่งซื้อ', '', () => completeRestock(request)));
            } else if (status === 'completed' && !request.received_at) {
                actions.append(actionButton('รับเข้าคลัง', 'button-success', () => receiveRestock(request, product)));
            }
            if (status !== 'received' && (String(request.requested_by) === String(state.profile.user_id)
                || String(state.profile.role).toLowerCase() === 'admin')) {
                actions.append(actionButton('ลบ', 'button-danger', () => deleteRestock(request)));
            }
            return [
                request.request_no || `#${request.request_id}`,
                product ? `${product.product_code} · ${product.product_name}` : `สินค้า #${request.product_id}`,
                `+${formatNumber(request.requested_qty)} ${product ? product.unit || '' : ''}`.trim(),
                formatDate(request.requested_at),
                badge,
                request.note || request.order_note || '-',
                actions
            ];
        });
        const heading = pageHeader('คำขอสั่งของเข้า', `${formatNumber(data.length)} คำขอ`);
        heading.append(actionButton('สร้างคำขอสั่งซื้อ', 'button-primary', () => openRestockRequest(null)));
        pageContent.replaceChildren(
            heading,
            makeTable(['เลขที่คำขอ', 'สินค้า', 'จำนวน', 'วันที่ขอ', 'สถานะ', 'หมายเหตุ', 'จัดการ'], rows, 'ไม่มีคำขอสั่งสินค้า')
        );
    }

    function openRestockRequest(product) {
        const choices = state.products.filter((item) => !item.deleted_at);
        openActionDialog('สร้างคำขอสั่งซื้อ', [
            { name: 'product_id', label: 'สินค้า', type: 'select', required: true,
                value: product && product.product_id,
                options: choices.map((item) => ({ value: item.product_id, label: `${item.product_code} · ${item.product_name}` })) },
            { name: 'requested_qty', label: 'จำนวนที่ต้องการสั่ง', type: 'number', min: 1, step: 1, required: true, value: 1 },
            { name: 'suggested_min_stock', label: 'ปรับ Stock ขั้นต่ำเป็น (ไม่บังคับ)', type: 'number', min: 0, step: 1 },
            { name: 'note', label: 'หมายเหตุ', type: 'textarea', full: true }
        ], async (values) => {
            await runRpc('inventory_request_restock', {
                p_product_id: Number(values.product_id),
                p_requested_qty: Number(values.requested_qty),
                p_note: values.note || null,
                p_suggested_min_stock: values.suggested_min_stock === '' ? null : Number(values.suggested_min_stock)
            });
            await finishAction('ส่งคำขอสั่งซื้อเรียบร้อยแล้ว');
        });
    }

    function reviewRestock(request, decision) {
        const approving = decision === 'approve';
        openActionDialog(approving ? 'อนุมัติคำขอสั่งซื้อ' : 'ปฏิเสธคำขอสั่งซื้อ', [
            { name: 'note', label: 'หมายเหตุ', type: 'textarea', full: true,
                value: approving ? '' : 'ไม่อนุมัติรายการสั่งซื้อ' }
        ], async (values) => {
            await runRpc('inventory_review_restock', {
                p_request_id: request.request_id,
                p_decision: decision,
                p_note: values.note || null
            });
            await finishAction(approving ? 'อนุมัติคำขอเรียบร้อยแล้ว' : 'ปฏิเสธคำขอเรียบร้อยแล้ว');
        }, approving ? 'อนุมัติ' : 'ยืนยันการปฏิเสธ');
    }

    function completeRestock(request) {
        openActionDialog('บันทึกการสั่งซื้อ', [
            { name: 'order_note', label: 'หมายเหตุการสั่งซื้อ', type: 'textarea', full: true }
        ], async (values) => {
            await runRpc('inventory_complete_restock', {
                p_request_id: request.request_id,
                p_order_note: values.order_note || null
            });
            await finishAction('บันทึกสถานะสั่งซื้อแล้ว');
        }, 'บันทึกสั่งซื้อ');
    }

    function receiveRestock(request, product) {
        if (!product) {
            setMessage(appMessage, 'ไม่พบสินค้าที่เชื่อมโยงกับคำขอนี้', 'error');
            return;
        }
        openActionDialog('รับสินค้าเข้าคลัง', [
            { name: 'received_qty', label: `จำนวนรับเข้า (${product.unit || 'หน่วย'})`, type: 'number', min: 1, step: 1, required: true, value: request.requested_qty },
            { name: 'document_no', label: 'เลขที่เอกสาร', hint: 'เว้นว่างเพื่อสร้างเลขที่อัตโนมัติ' },
            { name: 'document_date', label: 'วันที่รับสินค้า', type: 'datetime-local', required: true, value: defaultDateTimeLocal() },
            { name: 'notes', label: 'หมายเหตุ', type: 'textarea', full: true },
            { name: 'document_file', label: 'ใบส่งของ / ไฟล์แนบ', type: 'file', accept: '.pdf,image/jpeg,image/png,image/webp',
                hint: 'รองรับ PDF หรือรูปภาพ ไม่เกิน 10 MB' }
        ], async (values) => {
            let uploadedPath = null;
            try {
                if (values.document_file && values.document_file.size) {
                    if (!['application/pdf', 'image/jpeg', 'image/png', 'image/webp'].includes(values.document_file.type)) {
                        throw new Error('ไฟล์แนบต้องเป็น PDF, JPG, PNG หรือ WEBP');
                    }
                    uploadedPath = await uploadFile('inventory-documents', `documents/${state.profile.user_id}`,
                        values.document_file, 10 * 1024 * 1024);
                }
                await runRpc('inventory_receive_restock', {
                    p_request_id: request.request_id,
                    p_received_qty: Number(values.received_qty),
                    p_document_no: values.document_no || null,
                    p_document_date: values.document_date ? new Date(values.document_date).toISOString() : null,
                    p_notes: values.notes || null,
                    p_document_file: uploadedPath
                });
            } catch (error) {
                if (uploadedPath) {
                    try {
                        await removeUploadedFile('inventory-documents', uploadedPath);
                    } catch (cleanupError) {
                        throw new Error(`${error.message}; ${cleanupError.message}`);
                    }
                }
                throw error;
            }
            await finishAction('รับสินค้าและปรับยอด Stock เรียบร้อยแล้ว');
        });
    }

    async function deleteRestock(request) {
        if (!window.confirm(`ย้ายคำขอ ${request.request_no || ''} ไปถังขยะหรือไม่?`)) return;
        try {
            await runRpc('inventory_soft_delete_restock', { p_request_id: request.request_id });
            await loadPage(state.currentPage);
            setMessage(appMessage, 'ย้ายคำขอไปถังขยะแล้ว', 'success');
        } catch (error) {
            setMessage(appMessage, error.message || 'ลบคำขอไม่สำเร็จ', 'error');
        }
    }

    async function fetchUsers() {
        if (String(state.profile.role).toLowerCase() !== 'admin') {
            throw new Error('เฉพาะผู้ดูแลระบบเท่านั้นที่ดูรายชื่อผู้ใช้ได้');
        }
        const { data, error } = await state.client.from('users')
            .select('user_id,username,full_name,role,created_at,deleted_at')
            .is('deleted_at', null).order('user_id', { ascending: true });
        if (error) throw error;
        const rows = data.map((user) => [
            formatNumber(user.user_id),
            node('span', 'product-name', user.username),
            user.full_name || '-',
            String(user.role || 'user').toUpperCase(),
            formatDate(user.created_at),
            (() => {
                const actions = node('div', 'row-actions');
                const roleSelect = node('select', 'user-role-select');
                roleSelect.setAttribute('aria-label', `เปลี่ยนสิทธิ์ ${user.username}`);
                roleSelect.append(new Option('USER', 'user'), new Option('ADMIN', 'admin'));
                roleSelect.value = String(user.role || 'user').toLowerCase();
                roleSelect.addEventListener('change', async () => {
                    try {
                        await runRpc('inventory_admin_update_role', {
                            p_user_id: user.user_id,
                            p_role: roleSelect.value
                        });
                        setMessage(appMessage, 'เปลี่ยนสิทธิ์ผู้ใช้เรียบร้อยแล้ว', 'success');
                        await loadPage(state.currentPage);
                    } catch (roleError) {
                        setMessage(appMessage, roleError.message || 'เปลี่ยนสิทธิ์ไม่สำเร็จ', 'error');
                        roleSelect.value = String(user.role || 'user').toLowerCase();
                    }
                });
                actions.append(roleSelect);
                if (String(user.user_id) !== String(state.profile.user_id)) {
                    actions.append(actionButton('ปิดใช้งาน', 'button-danger', () => deactivateUser(user)));
                }
                return actions;
            })()
        ]);
        const heading = pageHeader('ผู้ใช้งาน', `${formatNumber(data.length)} บัญชี · แสดงข้อมูลที่ไม่รวมรหัสผ่าน`);
        heading.append(actionButton('เชิญผู้ใช้', 'button-primary', openInviteUser));
        pageContent.replaceChildren(
            heading,
            makeTable(['รหัส', 'Username', 'ชื่อ-นามสกุล', 'สิทธิ์', 'สร้างเมื่อ', 'จัดการ'], rows, 'ไม่มีผู้ใช้งาน')
        );
    }

    function openInviteUser() {
        openActionDialog('เชิญผู้ใช้งานใหม่', [
            { name: 'email', label: 'อีเมลสำหรับเข้าสู่ระบบ', type: 'email', autocomplete: 'email', required: true },
            { name: 'username', label: 'Username', required: true, minLength: 3 },
            { name: 'full_name', label: 'ชื่อ-นามสกุล', required: true },
            { name: 'role', label: 'สิทธิ์', type: 'select', required: true, value: 'user',
                options: [{ value: 'user', label: 'User' }, { value: 'admin', label: 'Admin' }] }
        ], async (values) => {
            const { data, error } = await state.client.functions.invoke('admin-invite-user', {
                body: {
                    email: values.email,
                    username: values.username,
                    full_name: values.full_name,
                    role: values.role
                }
            });
            if (error) throw new Error(error.message || 'ส่งคำเชิญผู้ใช้ไม่สำเร็จ');
            await finishAction(data && data.message ? data.message : 'ส่งคำเชิญผู้ใช้เรียบร้อยแล้ว');
        }, 'ส่งคำเชิญ');
    }

    async function deactivateUser(user) {
        if (!window.confirm(`ปิดใช้งานบัญชี ${user.username} และย้ายไปถังขยะหรือไม่?`)) return;
        try {
            await runRpc('inventory_admin_soft_delete_user', { p_user_id: user.user_id });
            await loadPage(state.currentPage);
            setMessage(appMessage, 'ปิดใช้งานบัญชีผู้ใช้แล้ว', 'success');
        } catch (error) {
            setMessage(appMessage, error.message || 'ปิดใช้งานผู้ใช้ไม่สำเร็จ', 'error');
        }
    }

    async function restoreTrashItem(entity, id, label) {
        if (!window.confirm(`กู้คืน ${label} หรือไม่?`)) return;
        try {
            if (entity === 'document') {
                await runRpc('inventory_review_stock_document', {
                    p_document_id: id,
                    p_action: 'restore'
                });
            } else {
                await runRpc('inventory_admin_restore_entity', {
                    p_entity_type: entity,
                    p_entity_id: id
                });
            }
            await loadInitialData();
            await loadPage('trash');
            setMessage(appMessage, 'กู้คืนรายการเรียบร้อยแล้ว', 'success');
        } catch (error) {
            setMessage(appMessage, error.message || 'กู้คืนรายการไม่สำเร็จ', 'error');
        }
    }

    async function fetchTrash() {
        if (String(state.profile.role).toLowerCase() !== 'admin') {
            throw new Error('เฉพาะผู้ดูแลระบบเท่านั้นที่เปิดถังขยะได้');
        }
        const [products, categories, movements, restocks, users] = await Promise.all([
            state.client.from('products').select('product_id,product_name,deleted_at').not('deleted_at', 'is', null),
            state.client.from('categories').select('category_id,category_name,deleted_at').not('deleted_at', 'is', null),
            state.client.from('stock_documents').select('document_id,document_no,deleted_at').not('deleted_at', 'is', null),
            state.client.from('restock_requests').select('request_id,request_no,deleted_at').not('deleted_at', 'is', null),
            state.client.from('users').select('user_id,username,full_name,deleted_at').not('deleted_at', 'is', null)
        ]);
        for (const result of [products, categories, movements, restocks, users]) {
            if (result.error) throw result.error;
        }
        const entries = [
            ...products.data.map((item) => ({ type: 'product', id: item.product_id, label: item.product_name, kind: 'สินค้า', date: item.deleted_at })),
            ...categories.data.map((item) => ({ type: 'category', id: item.category_id, label: item.category_name, kind: 'หมวดหมู่', date: item.deleted_at })),
            ...movements.data.map((item) => ({ type: 'document', id: item.document_id, label: item.document_no || `เอกสาร #${item.document_id}`, kind: 'เอกสาร Stock', date: item.deleted_at })),
            ...restocks.data.map((item) => ({ type: 'restock', id: item.request_id, label: item.request_no || `คำขอ #${item.request_id}`, kind: 'คำขอสั่งซื้อ', date: item.deleted_at })),
            ...users.data.map((item) => ({ type: 'user', id: item.user_id, label: `${item.username}${item.full_name ? ` · ${item.full_name}` : ''}`, kind: 'ผู้ใช้งาน', date: item.deleted_at }))
        ].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
        const rows = entries.map((item) => [
            item.kind,
            item.label,
            formatDate(item.date),
            actionButton('กู้คืน', 'button-success', () => restoreTrashItem(item.type, item.id, item.label))
        ]);
        pageContent.replaceChildren(
            pageHeader('ถังขยะ', 'กู้คืนรายการที่ลบแบบนุ่มนวลได้ · รายการสต็อกจะถูกตรวจสอบก่อนกู้คืน'),
            makeTable(['ประเภท', 'รายการ', 'ลบเมื่อ', 'จัดการ'], rows, 'ถังขยะว่าง')
        );
    }

    async function loadPage(page) {
        if (!pageNames[page]) page = 'dashboard';
        if (['users', 'trash'].includes(page) && String(state.profile.role).toLowerCase() !== 'admin') page = 'dashboard';
        state.currentPage = page;
        document.getElementById('page-title').textContent = pageNames[page];
        document.querySelectorAll('#main-nav [data-page]').forEach((button) => {
            button.classList.toggle('active', button.dataset.page === page);
        });
        clearMessage(appMessage);
        showLoading(pageNames[page]);
        let loaded = true;
        try {
            if (page === 'dashboard') renderDashboard();
            else if (page === 'products') renderProducts('');
            else if (page === 'categories') renderCategories();
            else if (page === 'movements') await fetchMovements();
            else if (page === 'restocks') await fetchRestocks();
            else if (page === 'trash') await fetchTrash();
            else if (page === 'users') await fetchUsers();
        } catch (error) {
            showPageError(error);
            loaded = false;
        }
        document.getElementById('sidebar').classList.remove('open');
        document.getElementById('mobile-backdrop').classList.remove('open');
        return loaded;
    }

    async function loadInitialData() {
        const [products, categories] = await Promise.all([
            state.client.from('products')
                .select('product_id,reference_code,product_code,product_name,product_name_en,model,size,packaging,quantity,unit,minimum_stock,category_id,image,product_image,description,deleted_at')
                .is('deleted_at', null).order('product_code', { ascending: true }).limit(1000),
            state.client.from('categories')
                .select('category_id,category_name,description,deleted_at')
                .is('deleted_at', null).order('category_name', { ascending: true })
        ]);
        if (products.error) throw products.error;
        if (categories.error) throw categories.error;
        state.products = products.data;
        state.categories = categories.data;
    }

    async function authenticate() {
        const { data, error } = await state.client.auth.getSession();
        if (error) throw error;
        if (!data.session) return;
        state.profile = await getProfile();
        await loadInitialData();
        showApp();
        await loadPage(location.hash.slice(1) || 'dashboard');
    }

    async function login(event) {
        event.preventDefault();
        clearMessage(authMessage);
        loginButton.disabled = true;
        try {
            const form = new FormData(loginForm);
            const { error } = await state.client.auth.signInWithPassword({
                email: String(form.get('email') || '').trim(),
                password: String(form.get('password') || '')
            });
            if (error) throw new Error('เข้าสู่ระบบไม่สำเร็จ กรุณาตรวจสอบอีเมลและรหัสผ่าน');
            state.profile = await getProfile();
            await loadInitialData();
            showApp();
            await loadPage('dashboard');
        } catch (error) {
            await state.client.auth.signOut();
            showAuth();
            setMessage(authMessage, error.message || 'เข้าสู่ระบบไม่สำเร็จ', 'error');
        } finally {
            loginButton.disabled = false;
        }
    }

    async function requestPasswordReset() {
        clearMessage(authMessage);
        const email = document.getElementById('email').value.trim();
        if (!email) {
            setMessage(authMessage, 'กรุณากรอกอีเมลก่อนขอลิงก์ตั้งรหัสผ่านใหม่', 'error');
            return;
        }
        try {
            const redirectTo = new URL('./', location.href).toString();
            const { error } = await state.client.auth.resetPasswordForEmail(email, { redirectTo });
            if (error) throw error;
            setMessage(authMessage, 'หากอีเมลนี้ผูกกับบัญชี ระบบจะส่งลิงก์ตั้งรหัสผ่านให้', 'success');
        } catch (error) {
            setMessage(authMessage, 'ส่งคำขอตั้งรหัสผ่านไม่สำเร็จ กรุณาตรวจสอบการตั้งค่า Supabase Auth', 'error');
        }
    }

    async function updatePassword(event) {
        event.preventDefault();
        const password = document.getElementById('new-password').value;
        if (password.length < 8) {
            setMessage(authMessage, 'รหัสผ่านใหม่ต้องมีอย่างน้อย 8 ตัวอักษร', 'error');
            return;
        }
        const { error } = await state.client.auth.updateUser({ password });
        if (error) {
            setMessage(authMessage, 'เปลี่ยนรหัสผ่านไม่สำเร็จ กรุณาขอลิงก์ใหม่', 'error');
            return;
        }
        const { error: signOutError } = await state.client.auth.signOut();
        if (signOutError) {
            setMessage(authMessage, 'เปลี่ยนรหัสผ่านแล้ว แต่ออกจากระบบไม่สำเร็จ กรุณาปิดหน้านี้', 'error');
            return;
        }
        recoveryForm.reset();
        recoveryForm.hidden = true;
        loginForm.hidden = false;
        setMessage(authMessage, 'ตั้งรหัสผ่านใหม่แล้ว กรุณาเข้าสู่ระบบ', 'success');
    }

    async function logout() {
        const { error } = await state.client.auth.signOut();
        if (error) {
            setMessage(appMessage, 'ออกจากระบบไม่สำเร็จ กรุณาลองอีกครั้ง', 'error');
            return;
        }
        state.profile = null;
        state.products = [];
        state.categories = [];
        showAuth();
    }

    function initialize() {
        loginForm.addEventListener('submit', login);
        recoveryForm.addEventListener('submit', updatePassword);
        document.getElementById('reset-button').addEventListener('click', requestPasswordReset);
        document.getElementById('logout-button').addEventListener('click', logout);
        document.getElementById('main-nav').addEventListener('click', (event) => {
            const button = event.target.closest('[data-page]');
            if (!button) return;
            location.hash = button.dataset.page;
            loadPage(button.dataset.page);
        });
        window.addEventListener('hashchange', () => {
            if (state.profile) loadPage(location.hash.slice(1));
        });
        document.getElementById('menu-button').addEventListener('click', () => {
            document.getElementById('sidebar').classList.toggle('open');
            document.getElementById('mobile-backdrop').classList.toggle('open');
        });
        document.getElementById('mobile-backdrop').addEventListener('click', () => {
            document.getElementById('sidebar').classList.remove('open');
            document.getElementById('mobile-backdrop').classList.remove('open');
        });
        document.getElementById('action-form').addEventListener('submit', async (event) => {
            event.preventDefault();
            if (!state.dialogSubmit) return;
            const submit = document.getElementById('dialog-submit');
            const errorElement = document.getElementById('dialog-error');
            clearMessage(errorElement);
            submit.disabled = true;
            try {
                await state.dialogSubmit(readDialogValues());
            } catch (error) {
                setMessage(errorElement, error.message || 'บันทึกรายการไม่สำเร็จ', 'error');
            } finally {
                submit.disabled = false;
            }
        });
        document.getElementById('dialog-cancel').addEventListener('click', closeActionDialog);
        document.getElementById('dialog-close').addEventListener('click', closeActionDialog);
        document.getElementById('action-dialog').addEventListener('close', () => {
            state.dialogSubmit = null;
            state.dialogItems = null;
        });

        if (!config || !config.supabaseUrl || !config.supabaseAnonKey
            || config.supabaseUrl.includes('YOUR_PROJECT_REF')
            || config.supabaseAnonKey.includes('YOUR_SUPABASE_')) {
            setMessage(authMessage,
                'เว็บยังไม่ได้เชื่อม Supabase: สร้าง assets/js/config.js จาก config.example.js แล้วใส่ Project URL และ Publishable/anon key เท่านั้น ห้ามใช้ service_role key และอย่าเชื่อม production ก่อนทดสอบ RLS/migrations',
                'error');
            return;
        }
        if (!window.supabase || typeof window.supabase.createClient !== 'function') {
            setMessage(authMessage, 'โหลดไลบรารี Supabase ไม่สำเร็จ กรุณาตรวจสอบอินเทอร์เน็ต', 'error');
            return;
        }

        state.client = window.supabase.createClient(config.supabaseUrl, config.supabaseAnonKey);
        state.client.auth.onAuthStateChange((event) => {
            if (event === 'PASSWORD_RECOVERY') {
                loginForm.hidden = true;
                recoveryForm.hidden = false;
                authView.hidden = false;
                appView.hidden = true;
            }
        });
        authenticate().then(() => {
            loginButton.disabled = false;
            document.getElementById('reset-button').disabled = false;
        }).catch((error) => {
            showAuth();
            setMessage(authMessage, error.message || 'เริ่มต้น Supabase ไม่สำเร็จ', 'error');
            state.client.auth.signOut();
        });
    }

    initialize();
}());


(function () {
        'use strict';

        const password = document.getElementById('password');
        const passwordToggle = document.getElementById('password-toggle');
        const sidebarLogout = document.getElementById('sidebar-logout-button');
        const logoutButton = document.getElementById('logout-button');
        const sidebarUser = document.querySelector('.sidebar-user');
        const topbarUserName = document.getElementById('topbar-user-name');
        const topbarUserRole = document.getElementById('topbar-user-role');

        passwordToggle.addEventListener('click', () => {
                    const visible = password.type === 'password';
                    password.type = visible ? 'text' : 'password';
                    passwordToggle.setAttribute('aria-pressed', String(visible));
                    passwordToggle.setAttribute('aria-label', visible ? 'ซ่อนรหัสผ่าน' : 'แสดงรหัสผ่าน');
                    passwordToggle.querySelector('i').className = `bx ${visible ? 'bx-hide' : 'bx-show'}`;
        });

        sidebarLogout.addEventListener('click', () => logoutButton.click());

        const syncTopbarUser = () => {
                    const name = document.getElementById('user-name').textContent;
                    const role = document.getElementById('user-role').textContent.toLowerCase();
                    topbarUserName.textContent = name;
                    topbarUserRole.textContent = role === 'admin' ? 'ผู้ดูแลระบบ' : 'ผู้ใช้งาน';
        };

        new MutationObserver(syncTopbarUser).observe(sidebarUser, {
                    childList: true,
                    characterData: true,
                    subtree: true
        });
        syncTopbarUser();
}());
