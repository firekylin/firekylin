import i18n from '@admin/i18n';
import {useTranslation} from 'react-i18next';
import axios from 'axios';
import AIImage, {saveImage} from '../../components/ai-image';
import * as React from 'react';
import { Button, Tabs, Table, Tag, Select, Checkbox, Input, Modal, Space, Upload, message } from 'antd';
import {
    CopyOutlined,
    DeleteOutlined,
    InboxOutlined,
} from '@ant-design/icons';
import BreadCrumb from '../../components/breadcrumb';
import type { IResult } from '../../models/http.model';
import { http } from '../../utils/http';
import './media.less';

interface Attachment {
    id: number;
    title: string;
    url: string;
    references?: {id?: number; type: string; title: string; href?: string}[];
    mediaKind?: string;
    attachment: {
        name: string;
        url: string;
        size: number;
        mime: string;
        storage: string;
        aiGenerated?: boolean;
    };
}
const kindLabels: Record<string, string> = {
    image: '图片', audio: '音频', video: '视频', archive: '压缩包', document: '文档', other: '其他',
};

function formatSize(value: number) {
    if (!Number.isFinite(value) || value <= 0) return '0 B';
    const unit = value >= 1024 ** 3 ? 'GB' : value >= 1024 ** 2 ? 'MB' : value >= 1024 ? 'KB' : 'B';
    const divisor = {GB: 1024 ** 3, MB: 1024 ** 2, KB: 1024, B: 1}[unit];
    return `${Number((value / divisor).toFixed(2))} ${unit}`;
}

async function deleteAttachment(id: number) {
    const {data} = await axios.post<IResult<unknown>>(`/admin/api/attachment/${id}?method=delete`);
    if (data.errno !== 0) {
        throw new Error(data.errmsg || '删除失败');
    }
}

function deletionFailure(error: unknown) {
    if (axios.isAxiosError<IResult<unknown>>(error) && error.response?.data?.errmsg) {
        return i18n.t(error.response.data.errmsg);
    }
    return i18n.t((error instanceof Error && error.message) || '删除失败');
}

export default function Media(props: any) {
    useTranslation('admin');
    const [open, setOpen] = React.useState(false), [tab, setTab] = React.useState('local');
    const [enabled, setEnabled] = React.useState(false), [busy, setBusy] = React.useState(false);
    const [link, setLink] = React.useState(''), [selected, setSelected] = React.useState<any>(null);
    React.useEffect(() => {axios.get('/admin/api/ai-editor').then(r => setEnabled(!!r.data.data?.features?.image)).catch(() => {})}, []);
    const [state, setState] = React.useState(() => ({
        loading: false,
        data: [] as Attachment[],
        total: 0,
        page: 1,
        keyword: '',
        unlinked: false,
        kind: '',
    }));
    const [selectedIds, setSelectedIds] = React.useState<number[]>([]);
    const legacyRef = React.useRef({});
    const legacy = legacyRef.current as any;
    legacy.state = state;
    legacy.setState = (update: any, callback?: () => void) => {
        setState((previous: any) => {
            const next = {
                ...previous,
                ...(typeof update === 'function' ? update(previous, props) : update),
            };
            legacy.state = next;
            return next;
        });
        if (callback) queueMicrotask(callback);
    };
    if (!legacy.__initialized) {
        legacy.__initialized = true;
    }
    legacy.onMount = function onMount() {
        legacy.load();
    };
    legacy.load = function load(page = legacy.state.page) {
        legacy.setState({ loading: true });
        setSelectedIds([]);
        http.get<any>('/admin/api/attachment', {
            page,
            pageSize: 24,
            keyword: legacy.state.keyword,
            kind: legacy.state.kind || undefined,
            unlinked: legacy.state.unlinked ? '1' : undefined,
        }).subscribe((res) => {
            if (res.errno === 0) {
                legacy.setState({
                    ...(res.data as any),
                    total: Number(res.data.count) || 0,
                    page,
                    loading: false,
                });
            } else legacy.setState({ loading: false });
        });
    };
    legacy.copy = function copy(value: string) {
        navigator.clipboard.writeText(value).then(() => message.success(i18n.t("链接已复制")));
    };
    legacy.remove = function remove(item: Attachment) {
        Modal.confirm({
            title: i18n.t("确定删除“{{value0}}”？", {value0: item.title}),
            content: i18n.t("将永久删除附件记录及对应文件。共用的远程文件会保留到最后一条附件记录被删除。"),
            onOk: async () => {
                try {
                    await deleteAttachment(item.id);
                } catch (error) {
                    message.error(deletionFailure(error));
                    return;
                }
                message.success(i18n.t("删除成功"));
                legacy.load();
            },
        });
    };
    legacy.render = function render() {
        return (
            <>
                <BreadCrumb {...props} />
                <div className="media-page">
                    <Space className="media-toolbar" wrap style={{display: 'flex', justifyContent: 'flex-end'}}>
                        <Checkbox checked={state.unlinked} onChange={event => {
                            legacy.setState({unlinked: event.target.checked, page: 1}, () => legacy.load(1));
                        }}>只看未关联资源</Checkbox>
                        <Button disabled={!selectedIds.length} danger onClick={() => Modal.confirm({
                            title: i18n.t("删除选中的 {{count}} 个未关联资源？", {count: selectedIds.length}),
                            content: i18n.t("将永久删除附件记录及对应文件。共用的远程文件会保留到最后一条附件记录被删除。删除前会重新检查内容引用。"),
                            onOk: async () => {
                                let removed = 0;
                                try {
                                    for (const id of selectedIds) {
                                        await deleteAttachment(id);
                                        removed++;
                                    }
                                    message.success(i18n.t("已删除 {{count}} 个资源", {count: removed}));
                                } catch (error) {
                                    message.error(i18n.t("已删除 {{count}} 个资源。后续删除已停止。{{reason}}", {
                                        count: removed,
                                        reason: deletionFailure(error),
                                    }));
                                } finally {
                                    legacy.load();
                                }
                            }
                        })}>{i18n.t("批量删除")}{selectedIds.length ? `（${selectedIds.length}）` : ''}</Button>

                        <Select aria-label="资源类型" value={state.kind} style={{width: 130}}
                            options={[{value: '', label: '全部类型'}, ...Object.entries(kindLabels).map(([value, label]) => ({value, label}))]}
                            onChange={kind => legacy.setState({kind, page: 1}, () => legacy.load(1))} />
                        <Input.Search
                            placeholder={i18n.t("按文件名搜索")}
                            allowClear
                            enterButton
                            value={legacy.state.keyword}
                            onChange={(event) =>
                                legacy.setState({ keyword: event.target.value })
                            }
                            onSearch={() =>
                                legacy.setState({ page: 1 }, () => legacy.load(1))
                            }
                        />
                        <Button type="primary" onClick={() => {setSelected(null); setLink(''); setTab('local'); setOpen(true)}}>{i18n.t("新增媒体")}</Button>
                    </Space>
                    <Modal title={i18n.t("新增媒体")} open={open} destroyOnHidden confirmLoading={busy} closable={!busy} mask={{closable: !busy}} keyboard={!busy} onCancel={() => {if (!busy) setOpen(false)}} okButtonProps={{disabled: busy || (tab === 'ai' && !selected)}} onOk={async() => {
                        setBusy(true);
                        try {
                            if (tab === 'ai') await saveImage(selected);
                            if (tab === 'network') {
                                if (!link.trim()) throw new Error(i18n.t("请输入图片地址"));
                                const res = await axios.post('/admin/api/file', {fileUrl: link});
                                if (res.data.errno !== 0) throw new Error(i18n.t(res.data.errmsg || '') || i18n.t("抓取失败"));
                            }
                            setOpen(false); legacy.load(1);
                        } catch(e: any) {message.error(i18n.t(e.message || ''))} finally {setBusy(false)}
                    }}><Tabs activeKey={tab} onChange={key => {if (!busy) setTab(key)}} items={[
                        {key: 'local', label: i18n.t("本地上传"), children: <Upload.Dragger
                            name="file"
                            action="/admin/api/file"
                            showUploadList={false}
                            multiple={true}
                            onChange={(info) => {
                                if (info.file.status === 'done') {
                                    if (info.file.response.errno === 0) {
                                        message.success(i18n.t("{{value0}} 上传成功", {value0: info.file.name}));
                                        legacy.load(1);
                                    } else message.error(i18n.t(info.file.response.errmsg || ''));
                                }
                            }}
                        >
                            <InboxOutlined />{i18n.t(" 点击或拖放文件到这里上传")}
                        </Upload.Dragger>},
                        {key: 'network', label: i18n.t("从网络上抓取"), children: <><p>{i18n.t("链接地址：")}</p><Input value={link} onChange={e => setLink(e.target.value)}/></>},
                        ...(enabled ? [{key: 'ai', label: i18n.t("AI 生成"), children: <AIImage onSelect={setSelected} onBusy={setBusy}/>}]: [])
                    ]}/></Modal>
                    <Table<Attachment>
                        rowKey="id"
                        dataSource={state.data}
                        loading={state.loading}
                        scroll={{x: 1000}}
                        rowSelection={{
                            selectedRowKeys: selectedIds,
                            onChange: keys => setSelectedIds(keys.map(Number)),
                            getCheckboxProps: item => ({disabled: !!item.references?.length}),
                        }}
                        pagination={{
                            current: state.page,
                            pageSize: 24,
                            total: state.total,
                            showSizeChanger: false,
                            hideOnSinglePage: true,
                            onChange: page => legacy.load(page),
                        }}
                        columns={[
                            {title: 'ID', dataIndex: 'id', width: 80},
                            {title: '资源', key: 'resource', width: 300, render: (_, item) => (
                                <Space>
                                    {item.attachment.mime?.startsWith('image/') && (
                                        <img src={item.attachment.url} alt="" loading="lazy"
                                            style={{width: 48, height: 48, objectFit: 'cover', borderRadius: 4}} />
                                    )}
                                    <a href={item.url} target="_blank" rel="noreferrer"
                                        style={{overflowWrap: 'anywhere'}}>{item.title}</a>
                                    {item.attachment.aiGenerated && <Tag color="purple">AI 生成</Tag>}
                                </Space>
                            )},
                            {title: '类型', key: 'mime', width: 180,
                                render: (_, item) => kindLabels[item.mediaKind || 'other'] || '其他'},
                            {title: '大小', key: 'size', width: 100,
                                render: (_, item) => formatSize(item.attachment.size)},
                            {title: '关联内容', key: 'references', render: (_, item) => (
                                item.references?.length ? item.references.map((reference, index) => (
                                    <div key={`${reference.type}-${reference.id || index}`}>
                                        {reference.href ? <a href={reference.href} target="_blank" rel="noreferrer">《{reference.title}》</a> : `《${reference.title}》`}
                                    </div>
                                )) : null
                            )},
                            {title: '操作', key: 'actions', width: 200, render: (_, item) => (
                                <Space>
                                    <Button type="link" size="small" icon={<CopyOutlined />}
                                        onClick={() => legacy.copy(item.attachment.url)} aria-label="复制文件链接" />
                                    <Button type="link" size="small" danger icon={<DeleteOutlined />}
                                        disabled={!!item.references?.length}
                                        onClick={() => legacy.remove(item)} aria-label="删除资源" />
                                </Space>
                            )},
                        ]}
                    />
                </div>
            </>
        );
    };
    React.useEffect(() => {
        legacy.onMount();
    }, []);
    return legacy.render();
}
