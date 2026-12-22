FROM golang:1.25-alpine AS build
WORKDIR /src
COPY sdk ./sdk
COPY example ./example
RUN cd example && CGO_ENABLED=0 go build -o /shop .

FROM alpine:3.22
COPY --from=build /shop /shop
EXPOSE 9000
CMD ["/shop"]
