FROM openresty/openresty:alpine

# 清除 Docker daemon 全局代理
ENV HTTP_PROXY=""
ENV HTTPS_PROXY=""
ENV http_proxy=""
ENV https_proxy=""

# 将 dehydrated 拷贝到构建上下文
COPY dehydrated /tmp/dehydrated

# 安装 lua-resty-auto-ssl
RUN apk add --no-cache bash curl gcc musl-dev make openssl openssl-dev lua5.1-dev perl luarocks5.1 \
    # 先装 lua-resty-http
    && luarocks-5.1 install lua-resty-http \
    # 创建 gcc 包装器，传递额外的 CFLAGS 以兼容新版 GCC
    && mv /usr/bin/gcc /usr/bin/gcc.real \
    && printf '#!/bin/sh\nexec /usr/bin/gcc.real -Wno-error=incompatible-pointer-types "$@"' > /usr/bin/gcc \
    && chmod +x /usr/bin/gcc \
    # 安装 lua-resty-auto-ssl
    && luarocks-5.1 install lua-resty-auto-ssl \
    # 替换 dehydrated 为支持 ACME v2 的最新版本（0.7.1）
    && chmod +x /tmp/dehydrated \
    && cp /tmp/dehydrated /usr/local/lib/luarocks/rocks-5.1/lua-resty-auto-ssl/0.13.1-1/bin/resty-auto-ssl/dehydrated \
    && apk del gcc musl-dev make openssl-dev lua5.1-dev perl luarocks5.1 \
    && rm -f /usr/bin/gcc.real \
    && rm -rf /tmp/*

COPY nginx.conf /usr/local/openresty/nginx/conf/nginx.conf
COPY entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh

EXPOSE 80 443
CMD ["/entrypoint.sh"]
