FROM golang:1.26-alpine AS build
WORKDIR /src
COPY sdk/go.mod sdk/go.sum ./sdk/
COPY example/go.mod example/go.sum ./example/
RUN cd example && go mod download
COPY sdk ./sdk
COPY example ./example
RUN cd example && CGO_ENABLED=0 go build -o /demo .

FROM alpine:3.22
COPY --from=build /demo /demo
USER nobody
CMD ["/demo"]
