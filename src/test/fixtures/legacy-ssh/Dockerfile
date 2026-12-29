FROM alpine:3.20
RUN apk add --no-cache openssh && \
    adduser -D tester && echo 'tester:tester' | chpasswd
COPY start.sh /start.sh
CMD ["sh", "/start.sh"]
