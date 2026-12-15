import i18n from '@admin/i18n';
import {useTranslation} from 'react-i18next';
import * as React from 'react';
import { Button, Input, Modal, Select, Space, Table, Tabs, Tag, message } from 'antd';
import BreadCrumb from '../../components/breadcrumb';
import { http } from '../../utils/http';
import firekylin from '../../utils/firekylin';
import './comment.less';
import axios from 'axios';
import {Dropdown} from 'antd';
import AiSparkleIcon from '../../components/ai-sparkle-icon';

const getCommentStatus = (): Record<string, { color: string; text: string }> => ({
    approved: { color: 'green', text: i18n.t("已通过") },
    waiting: { color: 'orange', text: i18n.t("待审核") },
    spam: { color: 'red', text: i18n.t("垃圾评论") },
});
export default function Comment(props: any) {
    useTranslation('admin');
    const [state, setState] = React.useState(() => ({
        loading: false,
        data: [],
        total: 0,
        page: 1,
        status: '',
        searchType: 'keyword',
        searchValue: '',
        editing: null,
        content: '',
    }));
    const [replyId, setReplyId] = React.useState<number | null>(null);
    const [reply, setReply] = React.useState('');
    const [tone, setTone] = React.useState('亲切口吻');
    const [busy, setBusy] = React.useState(false);
    const [suggestEnabled, setSuggestEnabled] = React.useState(false);
    const replyAction = async(operation: string) => {
        setBusy(true);
        try {
            const {data} = await axios.post('/admin/api/comment', {id: replyId, operation, comment: reply, tone},
                {headers: {'X-CSRF-Token': window.SysConfig.csrfToken}});
            if (data.errno !== 0) throw new Error(i18n.t(data.errmsg || '') || i18n.t("操作失败"));
            if (operation === 'suggestReply') setReply(data.data.text);
            else {setReplyId(null); setReply(''); legacy.load(); message.success(i18n.t("回复成功"))}
        } catch (error: any) {message.error(i18n.t(error.response?.data?.errmsg || '') || i18n.t(error.message || '') || i18n.t("操作失败"))}
        finally {setBusy(false)}
    };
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
        legacy.search = (searchValue = legacy.state.searchValue) => {
            legacy.setState({ page: 1, searchValue }, () => legacy.load(1));
        };
    }
    legacy.onMount = function onMount() {
        legacy.load();
    };
    legacy.load = function load(page = legacy.state.page, status = legacy.state.status) {
        legacy.setState({ loading: true });
        const { searchType, searchValue } = legacy.state;
        const keyword = searchType === 'keyword' ? searchValue : '';
        const author = searchType === 'author' ? searchValue : '';
        http.get<any>('/admin/api/comment', {
            page,
            pageSize: 20,
            status,
            keyword,
            author,
        }).subscribe((res) => {
            if (res.errno === 0) {
                setSuggestEnabled(Boolean((res.data as any).features?.commentReply));
                legacy.setState({ ...(res.data as any), status, loading: false });
            }
            else legacy.setState({ loading: false });
        });
    };
    legacy.operate = function operate(id: number, operation: string, comment?: string) {
        http.post('/admin/api/comment', { id, operation, comment }, {
            headers: {'X-CSRF-Token': window.SysConfig.csrfToken},
        }).subscribe((res) => {
            if (res.errno === 0) {
                message.success(i18n.t("操作成功"));
                legacy.setState({ editing: null });
                legacy.load();
            }
        });
    };
    legacy.render = function render() {
        const isCommenter = Number(window.SysConfig.userInfo.type) === 4;
        const columns: any[] = [
            {
                title: i18n.t("作者"),
                key: 'author',
                width: 250,
                render: (_: any, row: any) => {
                    const avatar = (
                        <img
                            className="comment-author-avatar"
                            src={row.author_avatar}
                            alt={row.author_name}
                        />
                    );
                    const name = (
                        <span className="comment-author-name">{row.author_name}</span>
                    );
                    return (
                        <div className="comment-author">
                            {row.author_link ? (
                                <a
                                    href={row.author_link}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                >
                                    {avatar}
                                </a>
                            ) : (
                                avatar
                            )}
                            <div className="comment-author-info">
                                {row.author_link ? (
                                    <a
                                        href={row.author_link}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                    >
                                        {name}
                                    </a>
                                ) : (
                                    name
                                )}
                                <span>{row.author_email || '-'}</span>
                                <span>{row.ip || '-'}</span>
                            </div>
                        </div>
                    );
                },
            },
            {
                title: i18n.t("内容"),
                dataIndex: 'comment',
                render: (html: string | null, row: any) => (
                    <div className="comment-content">
                        <div className="comment-meta">
                            {firekylin.formatTime(row.inserted_at)}{i18n.t(" 于")}{' '}
                            <a
                                href={row.post_url}
                                target="_blank"
                                rel="noopener noreferrer"
                            >
                                {row.post_title}
                            </a>
                        </div>
                        {typeof row.orig === 'string' && typeof html === 'string' ? (
                            <div
                                className="comment-body"
                                dangerouslySetInnerHTML={{ __html: html }}
                            />
                        ) : (
                            <div className="comment-body comment-body-plain">
                                {row.orig ?? row.comment}
                            </div>
                        )}
                    </div>
                ),
            },
            {
                title: i18n.t("状态"),
                dataIndex: 'status',
                width: 100,
                render: (value: string) => {
                    const status = getCommentStatus()[value] || {
                        color: 'default',
                        text: i18n.t("未知"),
                    };
                    return <Tag color={status.color}>{status.text}</Tag>;
                },
            },
            {
                title: i18n.t("操作"),
                width: 270,
                render: (_: any, row: any) => (
                    <Space wrap>
                        {row.can_moderate && row.status !== 'approved' && (
                            <Button
                                size="small"
                                onClick={() => legacy.operate(row.id, 'approved')}
                            >
                                {i18n.t("通过")}
                            </Button>
                        )}
                        {row.can_moderate && row.status !== 'spam' && (
                            <Button
                                size="small"
                                danger
                                onClick={() => legacy.operate(row.id, 'spam')}
                            >
                                {i18n.t("垃圾")}
                            </Button>
                        )}
                        {row.can_moderate && row.status !== 'waiting' && (
                            <Button size="small" onClick={() => legacy.operate(row.id, 'waiting')}>
                                {i18n.t("待审核")}
                            </Button>
                        )}
                        <Button
                            size="small"
                            disabled={busy}
                            onClick={() => {
                                setReplyId(row.id);
                                setReply('');
                            }}
                        >
                            {i18n.t("回复")}
                        </Button>
                        <Button
                            size="small"
                            onClick={() =>
                                legacy.setState({
                                    editing: row,
                                    content: row.orig ?? row.comment,
                                })
                            }
                        >
                            {i18n.t("编辑")}
                        </Button>
                        <Button
                            size="small"
                            danger
                            onClick={() =>
                                Modal.confirm({
                                    title: i18n.t("确定删除这条评论？"),
                                    onOk: () => legacy.operate(row.id, 'delete'),
                                })
                            }
                        >
                            {i18n.t("删除")}
                        </Button>
                    </Space>
                ),
            },
        ];

        const table = () => (
            <Table
                rowKey="id"
                columns={columns}
                dataSource={legacy.state.data}
                loading={legacy.state.loading}
                expandable={{
                    expandedRowKeys: replyId === null ? [] : [replyId],
                    showExpandColumn: false,
                    expandedRowRender: () => <Space orientation="vertical" style={{width: '100%'}}>
                        <Input.TextArea aria-label={i18n.t("回复内容")} rows={4} disabled={busy} value={reply} onChange={event => setReply(event.target.value)} />
                        <Space>
                            <Button type="primary" disabled={busy || !reply.trim()} onClick={() => replyAction('reply')}>{i18n.t("回复")}</Button>
                            <Button disabled={busy} onClick={() => setReplyId(null)}>{i18n.t("取消")}</Button>
                            {!isCommenter && suggestEnabled && <Dropdown.Button disabled={busy} icon={<span>▾</span>}
                                menu={{selectedKeys: [tone], items: ['亲切口吻', '专业口吻', '诙谐口吻'].map(key => ({key, label: i18n.t(key)})), onClick: ({key}) => setTone(key)}}
                                onClick={() => replyAction('suggestReply')}><AiSparkleIcon />{i18n.t("建议回复")}</Dropdown.Button>}
                        </Space>
                    </Space>
                }}
                pagination={{
                    current: legacy.state.page,
                    pageSize: 20,
                    total: legacy.state.total,
                    onChange: (page) => {
                        legacy.setState({ page });
                        legacy.load(page);
                    },
                }}
            />
        );
        return (
            <>
                <BreadCrumb className="breadcrumb" {...props} />
                <div className="page-list comment-list">
                    <Tabs
                        className="tabs"
                        type="card"
                        activeKey={legacy.state.status || 'all'}
                        tabBarExtraContent={
                            <div className="comment-search">
                                <Select
                                    value={legacy.state.searchType}
                                    onChange={(searchType) =>
                                        legacy.setState({ searchType })
                                    }
                                >
                                    <Select.Option value="keyword">{i18n.t("内容")}</Select.Option>
                                    <Select.Option value="author">{i18n.t("作者")}</Select.Option>
                                </Select>
                                <Input.Search
                                    placeholder={i18n.t("请输入关键字")}
                                    value={legacy.state.searchValue}
                                    onChange={(event) =>
                                        legacy.setState({
                                            searchValue: event.target.value,
                                        })
                                    }
                                    onSearch={legacy.search}
                                    enterButton={true}
                                    allowClear
                                />
                            </div>
                        }
                        onChange={(key) => {
                            const status = key === 'all' ? '' : key;
                            legacy.setState({ page: 1, status });
                            legacy.load(1, status);
                        }}
                        items={[
                            { key: 'all', label: i18n.t("全部"), children: table() },
                            { key: 'waiting', label: i18n.t("待审核"), children: table() },
                            { key: 'spam', label: i18n.t("垃圾评论"), children: table() },
                        ]}
                    />
                </div>
                <Modal
                    title={i18n.t("编辑评论")}
                    open={Boolean(legacy.state.editing)}
                    onCancel={() => legacy.setState({ editing: null })}
                    onOk={() =>
                        legacy.operate(
                            legacy.state.editing.id,
                            'edit',
                            legacy.state.content,
                        )
                    }
                >
                    <Input.TextArea
                        rows={8}
                        value={legacy.state.content}
                        onChange={(event) =>
                            legacy.setState({ content: event.target.value })
                        }
                    />
                </Modal>
            </>
        );
    };
    React.useEffect(() => {
        legacy.onMount();
    }, []);
    return legacy.render();
}
